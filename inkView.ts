import { TextFileView, WorkspaceLeaf, Notice, TFile } from "obsidian";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { jsPDF } from "jspdf";
import type HandwrittenNotesPlugin from "./main";
import { NotebookOverviewModal, OverviewPageInfo } from "./overviewModal";
import { PdfImportModal } from "./pdfImportModal";
import {
	InkPoint, FreehandTool, InkStroke, ShapeType, ShapeObject, TextObject, ImageObject,
	PageType, CoverInfo, RulerState, InkPage, TemplateType, InkDoc, Tool,
	DEFAULT_BG, makeDefaultDoc, makeBlankPage, PAGE_PADDING, MIN_POINT_DISTANCE, HANDLE_RADIUS,
	SWIPE_MOVE_THRESHOLD, DEFAULT_PEN_SIZE, DEFAULT_TEXT_FONT_SIZE, RULER_SNAP_DIST,
	MIN_ZOOM, MAX_ZOOM, MAX_PINNED_COLORS, PRESET_COLORS, BG_PRESET_COLORS, todayString, isDarkColor,
} from "./inkTypes";
import {
	distToSegment, pointInPolygon, hitTestShapes, hitTestTexts, hitTestImages,
	maybeConstrainSquare, maybeConstrainLineAngle, rulerHandlePos, isPointOnRuler,
	distanceToRulerLine, projectOntoRuler, measureMultilineText,
} from "./inkGeometry";
import {
	drawTemplate, drawFreehandStroke, drawShape, drawTextObject, drawImageObject, drawRuler,
	drawLassoPath, drawLassoBounds, drawCoverInfo, drawSectionHeader, drawContentsHeader,
	drawContentsListForExport, drawDateStamp, drawSignatureLine, ContentsEntry,
} from "./inkRenderers";

export const INK_VIEW_TYPE = "ink-view";

interface PageEntry {
	wrapper: HTMLElement;
	pageBox: HTMLElement;
	canvas: HTMLCanvasElement;
	ctx: CanvasRenderingContext2D;
	buffer: HTMLCanvasElement;
	bufferCtx: CanvasRenderingContext2D;
	overlayEl: HTMLElement | null;
	index: number;
	zoom: number;
	panX: number;
	panY: number;
}

export class InkView extends TextFileView {
	plugin: HandwrittenNotesPlugin;
	doc: InkDoc = makeDefaultDoc();

	toolbarEl: HTMLElement;
	coreRowEl: HTMLElement;
	contextRowEl: HTMLElement;
	extrasEl: HTMLElement;
	moreBtn: HTMLElement;
	modeToggleBtn: HTMLElement;
	toolbarRevealTab: HTMLElement;
	thumbStripEl: HTMLElement;
	scrollEl: HTMLElement;
	modeIndicatorEl: HTMLElement;
	pageIndicatorEl: HTMLElement;
	deleteShapeBtn: HTMLElement;
	editTextBtn: HTMLElement;
	deleteTextBtn: HTMLElement;
	deleteImageBtn: HTMLElement;
	duplicateLassoBtn: HTMLElement;
	deleteLassoBtn: HTMLElement;
	dashedToggleEl: HTMLElement;
	straightToggleEl: HTMLElement;
	equalToggleEl: HTMLElement;
	colorBtn: HTMLElement;
	colorPopoverEl: HTMLElement | null = null;
	pageTypeSelect: HTMLSelectElement;
	coverInfoBtn: HTMLElement;
	sectionTitleBtn: HTMLElement;
	rulerToggleBtn: HTMLElement;
	signatureToggleBtn: HTMLElement;
	imageFileInput: HTMLInputElement;
	pdfFileInput: HTMLInputElement;
	resetZoomBtn: HTMLElement;

	toolButtons: Partial<Record<Tool, HTMLElement>> = {};
	extrasExpanded = false;
	toolbarHidden = false;

	pages: PageEntry[] = [];

	tool: Tool = "pen";
	currentColor = "#1e1e1e";
	currentSize = DEFAULT_PEN_SIZE;
	dashedLine = false;
	equalLock = false;
	straightLock = false;
	userPickedColor = false;
	recentColors: string[] = [];

	activeStroke: InkStroke | null = null;
	activePageIndex: number | null = null;
	activeStrokeRulerSnap: RulerState | null = null;

	draftShape: ShapeObject | null = null;
	draftShapePageIndex: number | null = null;

	selectedShape: { pageIndex: number; shapeId: string } | null = null;
	dragState: { pageIndex: number; shapeId: string; mode: "move" | "resize"; startX: number; startY: number; orig: { x1: number; y1: number; x2: number; y2: number }; } | null = null;

	selectedText: { pageIndex: number; textId: string } | null = null;
	textDragState: { pageIndex: number; textId: string; startX: number; startY: number; origX: number; origY: number } | null = null;
	textEditorEl: HTMLTextAreaElement | null = null;

	selectedImage: { pageIndex: number; imageId: string } | null = null;
	imageDragState: { pageIndex: number; imageId: string; mode: "move" | "resize"; startX: number; startY: number; orig: { x: number; y: number; width: number; height: number }; } | null = null;
	imageCache: Map<string, HTMLImageElement> = new Map();
	backdropCache: Map<string, HTMLImageElement> = new Map();

	rulerDrag: { pageIndex: number; mode: "move" | "rotate"; startX: number; startY: number; orig: RulerState } | null = null;

	draftLasso: { pageIndex: number; points: { x: number; y: number }[] } | null = null;
	lassoSelection: { pageIndex: number; strokeIndices: number[]; shapeIds: string[]; textIds: string[]; imageIds: string[]; bounds: { minX: number; minY: number; maxX: number; maxY: number }; } | null = null;
	lassoDrag: { pageIndex: number; startX: number; startY: number; dx: number; dy: number } | null = null;

	renderScheduled = false;
	pendingLivePageIndex: number | null = null;

	visiblePageIndex = 0;
	resizeObserver: ResizeObserver | null = null;

	touchDrag: { pointerId: number; startX: number; startScrollLeft: number; moved: boolean } | null = null;
	activeTouchPointers: Map<number, { x: number; y: number }> = new Map();
	panDrag: { pointerId: number; startX: number; startY: number; startPanX: number; startPanY: number } | null = null;
	pinchState: { startDist: number; startMidX: number; startMidY: number; startZoom: number; startPanX: number; startPanY: number } | null = null;

	lastTapTime = 0;
	lastTapX = 0;
	lastTapY = 0;
	doubleTapListenerAttached = false;

	constructor(leaf: WorkspaceLeaf, plugin: HandwrittenNotesPlugin) {
		super(leaf);
		this.plugin = plugin;
	}

	getViewType(): string { return INK_VIEW_TYPE; }
	getDisplayText(): string { return this.file?.basename ?? "Handwritten note"; }
	getIcon(): string { return "pen-tool"; }
	getViewData(): string { return JSON.stringify(this.doc); }

	setViewData(data: string, clear: boolean): void {
		try {
			this.doc = data && data.trim().length > 0 ? JSON.parse(data) : makeDefaultDoc();
		} catch (e) {
			this.doc = makeDefaultDoc();
		}
		if (!this.doc.pages || this.doc.pages.length === 0) this.doc.pages = [makeBlankPage()];
		for (const page of this.doc.pages as any[]) {
			if (!page.shapes) page.shapes = [];
			if (!page.texts) page.texts = [];
			if (!page.images) page.images = [];
			if (!page.backgroundColor) page.backgroundColor = DEFAULT_BG;
			for (const stroke of page.strokes) { if (!stroke.tool) stroke.tool = "pen"; }
			if (page.title && !page.type) {
				if (page === this.doc.pages[0]) { page.type = "cover"; page.coverInfo = { title: page.title }; }
				else { page.type = "section"; page.sectionTitle = page.title; }
				delete page.title;
			}
		}

		if (!this.userPickedColor && isDarkColor(this.doc.pages[0]?.backgroundColor)) this.currentColor = "#ffffff";

		this.buildLayout();
	}

	clear(): void { this.doc = makeDefaultDoc(); }

	async onOpen() { this.buildLayout(); }

	async onClose() {
		this.resizeObserver?.disconnect();
		this.closeColorPopover();
		this.contentEl.empty();
	}

	/** Called by the plugin when settings change elsewhere, so toolbar mode / auto-hide /
	 *  thumbnail-strip preferences apply immediately without reopening the note. */
	onSettingsChanged() {
		if (!this.toolbarEl) return;
		this.buildToolbar();
		this.thumbStripEl?.toggleClass("is-hidden", !this.plugin.settings.showThumbnailStrip);
	}

	// ---------- layout ----------

	private buildLayout() {
		const container = this.contentEl;
		container.empty();
		container.addClass("ink-view-container");

		if (!this.doubleTapListenerAttached) {
			container.addEventListener("pointerdown", (e: PointerEvent) => this.handlePossibleDoubleTap(e), true);
			this.doubleTapListenerAttached = true;
		}

		this.toolbarEl = container.createDiv({ cls: "ink-toolbar" });
		this.buildToolbar();

		this.toolbarRevealTab = container.createDiv({ cls: "ink-reveal-tab", text: "\u25be" });
		this.toolbarRevealTab.onclick = () => this.setToolbarHidden(false);

		this.thumbStripEl = container.createDiv({ cls: "ink-thumb-strip" });
		this.thumbStripEl.toggleClass("is-hidden", !this.plugin.settings.showThumbnailStrip);

		this.scrollEl = container.createDiv({ cls: "ink-pager" });
		this.setupSwipeNavigation();

		this.resizeObserver?.disconnect();
		this.resizeObserver = new ResizeObserver(() => {
			this.pages.forEach((p) => this.fitCanvasToViewport(p));
			this.snapToPage(this.visiblePageIndex, false);
		});
		this.resizeObserver.observe(this.scrollEl);

		this.pages = [];
		this.doc.pages.forEach((_, i) => this.addPageCanvas(i));
		this.updatePageIndicator();
		this.refreshPageTypeUI();
		this.rebuildThumbStrip();

		window.setTimeout(() => this.snapToPage(this.visiblePageIndex, false), 30);
	}

	private buildToolbar() {
		this.toolbarEl.empty();
		this.toolButtons = {};
		const reduced = this.plugin.settings.toolbarMode === "reduced";

		this.coreRowEl = this.toolbarEl.createDiv({ cls: "ink-toolbar-row ink-toolbar-core" });
		this.contextRowEl = this.toolbarEl.createDiv({ cls: "ink-toolbar-row ink-toolbar-context" });
		this.extrasEl = this.toolbarEl.createDiv({ cls: "ink-toolbar-row ink-toolbar-extras" });
		this.extrasEl.toggleClass("is-collapsed", reduced && !this.extrasExpanded);

		const coreDraw = this.coreRowEl.createDiv({ cls: "ink-group" });
		this.addToolButton(coreDraw, "pen", "\u270e Pen");
		this.addToolButton(coreDraw, "eraser", "\u2b1b Eraser");
		this.addToolButton(coreDraw, "select", "\u2b1a Select");

		this.colorBtn = this.coreRowEl.createEl("button", { cls: "ink-color-btn" });
		this.refreshColorBtn();
		this.colorBtn.onclick = (e) => this.toggleColorPopover(e);

		const sizeSelect = this.coreRowEl.createEl("select", { cls: "ink-size-select" });
		[1, 2, 3, 5, 8, 12, 18].forEach((s) => {
			const opt = sizeSelect.createEl("option", { text: `${s}px`, value: String(s) });
			if (s === this.currentSize) opt.selected = true;
		});
		sizeSelect.onchange = () => {
			this.currentSize = Number(sizeSelect.value);
			if (this.selectedShape) {
				const shape = this.findShape(this.selectedShape.pageIndex, this.selectedShape.shapeId);
				if (shape) { shape.strokeWidth = this.currentSize; this.markDirty(); this.paintPage(this.selectedShape.pageIndex); }
			}
		};

		const undoBtn = this.coreRowEl.createEl("button", { text: "Undo", cls: "ink-btn" });
		undoBtn.onclick = () => this.undo();

		if (reduced) {
			this.moreBtn = this.coreRowEl.createEl("button", { text: "\u22ef More", cls: "ink-btn" });
			this.moreBtn.toggleClass("is-active", this.extrasExpanded);
			this.moreBtn.onclick = () => {
				this.extrasExpanded = !this.extrasExpanded;
				this.extrasEl.toggleClass("is-collapsed", !this.extrasExpanded);
				this.moreBtn.toggleClass("is-active", this.extrasExpanded);
			};
		}

		this.modeToggleBtn = this.coreRowEl.createEl("button", { text: reduced ? "\u25a6 Big" : "\u25a4 Reduced", cls: "ink-btn" });
		this.modeToggleBtn.onclick = async () => {
			this.plugin.settings.toolbarMode = reduced ? "big" : "reduced";
			await this.plugin.saveSettings();
			this.plugin.refreshOpenViews();
		};

		const addPageBtn = this.coreRowEl.createEl("button", { text: "+ Page", cls: "ink-btn" });
		addPageBtn.onclick = () => this.insertPageAfterCurrent();

		const navGroup = this.coreRowEl.createDiv({ cls: "ink-group ink-nav-group" });
		const prevBtn = navGroup.createEl("button", { text: "\u2039", cls: "ink-btn" });
		prevBtn.onclick = () => this.snapToPage(this.visiblePageIndex - 1, true);
		this.pageIndicatorEl = navGroup.createSpan({ cls: "ink-page-indicator" });
		const nextBtn = navGroup.createEl("button", { text: "\u203a", cls: "ink-btn" });
		nextBtn.onclick = () => this.snapToPage(this.visiblePageIndex + 1, true);

		this.modeIndicatorEl = this.coreRowEl.createSpan({ cls: "ink-mode-indicator" });

		this.dashedToggleEl = this.contextRowEl.createEl("button", { text: "Dashed", cls: "ink-btn ink-toggle" });
		this.dashedToggleEl.onclick = () => {
			this.dashedLine = !this.dashedLine;
			this.dashedToggleEl.toggleClass("is-active", this.dashedLine);
			if (this.selectedShape) {
				const shape = this.findShape(this.selectedShape.pageIndex, this.selectedShape.shapeId);
				if (shape && shape.type === "line") { shape.dashed = this.dashedLine; this.markDirty(); this.paintPage(this.selectedShape.pageIndex); }
			}
		};
		this.straightToggleEl = this.contextRowEl.createEl("button", { text: "\u21c5 Snap 45\u00b0", cls: "ink-btn ink-toggle" });
		this.straightToggleEl.onclick = () => { this.straightLock = !this.straightLock; this.straightToggleEl.toggleClass("is-active", this.straightLock); };
		this.equalToggleEl = this.contextRowEl.createEl("button", { text: "1:1", cls: "ink-btn ink-toggle" });
		this.equalToggleEl.onclick = () => { this.equalLock = !this.equalLock; this.equalToggleEl.toggleClass("is-active", this.equalLock); };

		this.deleteShapeBtn = this.contextRowEl.createEl("button", { text: "Delete shape", cls: "ink-btn ink-toggle" });
		this.deleteShapeBtn.onclick = () => this.deleteSelectedShape();
		this.editTextBtn = this.contextRowEl.createEl("button", { text: "Edit text", cls: "ink-btn ink-toggle" });
		this.editTextBtn.onclick = (e) => this.editSelectedText(e);
		this.deleteTextBtn = this.contextRowEl.createEl("button", { text: "Delete text", cls: "ink-btn ink-toggle" });
		this.deleteTextBtn.onclick = () => this.deleteSelectedText();
		this.deleteImageBtn = this.contextRowEl.createEl("button", { text: "Delete image", cls: "ink-btn ink-toggle" });
		this.deleteImageBtn.onclick = () => this.deleteSelectedImage();
		this.duplicateLassoBtn = this.contextRowEl.createEl("button", { text: "Duplicate", cls: "ink-btn ink-toggle" });
		this.duplicateLassoBtn.onclick = () => this.duplicateLassoSelection();
		this.deleteLassoBtn = this.contextRowEl.createEl("button", { text: "Delete selection", cls: "ink-btn ink-toggle" });
		this.deleteLassoBtn.onclick = () => this.deleteLassoSelection();
		this.resetZoomBtn = this.contextRowEl.createEl("button", { text: "\u21b6 Reset zoom", cls: "ink-btn ink-toggle" });
		this.resetZoomBtn.onclick = () => this.resetZoom(this.visiblePageIndex);

		const implementGroup = this.extrasEl.createDiv({ cls: "ink-group" });
		this.addToolButton(implementGroup, "highlighter", "\u2592 Highlight");
		this.addToolButton(implementGroup, "pencil", "\u270f Pencil");
		this.addToolButton(implementGroup, "marker", "\u25cf Marker");
		this.addToolButton(implementGroup, "text", "T Text");
		this.addToolButton(implementGroup, "lasso", "\u2941 Lasso");

		const shapeGroup = this.extrasEl.createDiv({ cls: "ink-group" });
		this.addToolButton(shapeGroup, "line", "\u2571 Line");
		this.addToolButton(shapeGroup, "rect", "\u25ad Rect");
		this.addToolButton(shapeGroup, "ellipse", "\u25ef Circle");

		const bgBtn = this.extrasEl.createEl("button", { text: "\u25a3 Page colour", cls: "ink-btn" });
		bgBtn.onclick = (e) => this.openBackgroundPopover(e);

		const templateSelect = this.extrasEl.createEl("select", { cls: "ink-template-select" });
		(["blank", "lined", "grid", "dot", "isometric"] as const).forEach((t) => {
			const opt = templateSelect.createEl("option", { text: t, value: t });
			if (t === this.doc.template) opt.selected = true;
		});
		templateSelect.onchange = () => {
			this.doc.template = templateSelect.value as TemplateType;
			this.markDirty();
			this.pages.forEach((p) => { this.rebuildBuffer(p.index); this.paintPage(p.index); });
		};

		const typeGroup = this.extrasEl.createDiv({ cls: "ink-group" });
		this.pageTypeSelect = typeGroup.createEl("select", { cls: "ink-page-type-select" });
		([["normal", "Normal page"], ["cover", "Cover page"], ["section", "Section header"], ["contents", "Table of contents"]] as [PageType, string][])
			.forEach(([val, label]) => this.pageTypeSelect.createEl("option", { text: label, value: val }));
		this.pageTypeSelect.onchange = () => this.setPageType(this.visiblePageIndex, this.pageTypeSelect.value as PageType);
		this.coverInfoBtn = typeGroup.createEl("button", { text: "Edit cover", cls: "ink-btn ink-toggle" });
		this.coverInfoBtn.onclick = (e) => this.openCoverInfoPopover(e);
		this.sectionTitleBtn = typeGroup.createEl("button", { text: "Edit title", cls: "ink-btn ink-toggle" });
		this.sectionTitleBtn.onclick = (e) => this.openSectionTitlePopover(e);

		const mediaGroup = this.extrasEl.createDiv({ cls: "ink-group" });
		this.imageFileInput = mediaGroup.createEl("input", { type: "file", cls: "ink-hidden-file-input" });
		this.imageFileInput.accept = "image/*";
		this.imageFileInput.onchange = () => this.handleImageFileSelected();
		const imageBtn = mediaGroup.createEl("button", { text: "\ud83d\uddbc Image", cls: "ink-btn" });
		imageBtn.onclick = () => this.imageFileInput.click();

		this.pdfFileInput = mediaGroup.createEl("input", { type: "file", cls: "ink-hidden-file-input" });
		this.pdfFileInput.accept = "application/pdf";
		this.pdfFileInput.onchange = () => this.handlePdfFileSelected();
		const pdfBtn = mediaGroup.createEl("button", { text: "\ud83d\udcc4 Import PDF", cls: "ink-btn" });
		pdfBtn.onclick = () => this.pdfFileInput.click();

		this.rulerToggleBtn = this.extrasEl.createEl("button", { text: "\ud83d\udccf Ruler", cls: "ink-btn" });
		this.rulerToggleBtn.onclick = () => this.toggleRuler();
		this.signatureToggleBtn = this.extrasEl.createEl("button", { text: "\u270d Signature", cls: "ink-btn" });
		this.signatureToggleBtn.onclick = () => this.toggleSignatureLine();

		const exportBtn = this.extrasEl.createEl("button", { text: "\u2913 Export", cls: "ink-btn" });
		exportBtn.onclick = (e) => this.openExportPopover(e);
		const overviewBtn = this.extrasEl.createEl("button", { text: "\u229e Overview", cls: "ink-btn" });
		overviewBtn.onclick = () => this.openOverview();
		const tocJumpBtn = this.extrasEl.createEl("button", { text: "\u2630 Contents", cls: "ink-btn" });
		tocJumpBtn.onclick = () => this.jumpToContentsPage();

		this.refreshToolUI();
	}

	private addToolButton(parent: HTMLElement, tool: Tool, label: string) {
		const btn = parent.createEl("button", { text: label, cls: "ink-btn" });
		btn.onclick = () => {
			this.tool = tool;
			if (tool !== "select") { this.setSelectedShape(null); this.setSelectedText(null); this.setSelectedImage(null); }
			if (tool !== "lasso") this.clearLassoSelection();
			this.refreshToolUI();
		};
		this.toolButtons[tool] = btn;
	}

	private refreshToolUI() {
		Object.values(this.toolButtons).forEach((b) => b?.removeClass("is-active"));
		this.toolButtons[this.tool]?.addClass("is-active");

		const selectedShape = this.selectedShape ? this.findShape(this.selectedShape.pageIndex, this.selectedShape.shapeId) : undefined;
		const lineContext = this.tool === "line" || selectedShape?.type === "line";
		const rectEllipseContext = this.tool === "rect" || this.tool === "ellipse" || selectedShape?.type === "rect" || selectedShape?.type === "ellipse";

		this.dashedToggleEl.toggleClass("is-shown", lineContext);
		this.straightToggleEl.toggleClass("is-shown", lineContext);
		this.straightToggleEl.toggleClass("is-active", this.straightLock);
		this.equalToggleEl.toggleClass("is-shown", rectEllipseContext);
		this.equalToggleEl.toggleClass("is-active", this.equalLock);
		this.deleteShapeBtn.toggleClass("is-shown", this.selectedShape !== null);
		this.editTextBtn.toggleClass("is-shown", this.selectedText !== null);
		this.deleteTextBtn.toggleClass("is-shown", this.selectedText !== null);
		this.deleteImageBtn.toggleClass("is-shown", this.selectedImage !== null);
		this.duplicateLassoBtn.toggleClass("is-shown", this.lassoSelection !== null);
		this.deleteLassoBtn.toggleClass("is-shown", this.lassoSelection !== null);

		const entry = this.pages.find((p) => p.index === this.visiblePageIndex);
		this.resetZoomBtn?.toggleClass("is-shown", !!entry && entry.zoom > 1.02);

		if (this.modeIndicatorEl) {
			this.modeIndicatorEl.empty();
			const dot = this.modeIndicatorEl.createSpan({ cls: "ink-mode-dot" });
			const labels: Record<Tool, string> = {
				pen: "Pen", highlighter: "Highlighter", pencil: "Pencil", marker: "Marker", text: "Text",
				eraser: "Eraser", select: "Select", lasso: "Lasso", line: "Line", rect: "Rectangle", ellipse: "Circle",
			};
			if (this.tool === "eraser" || this.tool === "select" || this.tool === "lasso") dot.addClass("ink-mode-dot-eraser");
			else dot.style.background = this.currentColor;
			this.modeIndicatorEl.createSpan({ text: labels[this.tool], cls: "ink-mode-label" });
		}

		const cursorClass = this.tool === "eraser" ? "tool-eraser" : (this.tool === "select" || this.tool === "lasso") ? "tool-select" : "tool-pen";
		this.pages.forEach((p) => {
			p.canvas.removeClass("tool-pen", "tool-eraser", "tool-select");
			p.canvas.addClass(cursorClass);
		});
	}

	private refreshPageTypeUI() {
		const page = this.doc.pages[this.visiblePageIndex];
		if (!page || !this.pageTypeSelect) return;
		const type = page.type ?? "normal";
		this.pageTypeSelect.value = type;
		this.coverInfoBtn.toggleClass("is-shown", type === "cover");
		this.sectionTitleBtn.toggleClass("is-shown", type === "section");
		this.rulerToggleBtn.toggleClass("is-active", !!page.ruler);
		this.signatureToggleBtn.toggleClass("is-active", !!page.hasSignatureLine);
		this.refreshToolUI();
	}

	private updatePageIndicator() {
		this.pageIndicatorEl?.setText(`Page ${this.visiblePageIndex + 1} / ${this.doc.pages.length}`);
	}

	// ---------- toolbar auto-hide ----------

	private shouldAutoHideToolbar(): boolean {
		const s = this.plugin.settings;
		return s.toolbarMode === "big" ? s.autoHideBig : s.autoHideReduced;
	}

	private setToolbarHidden(hidden: boolean) {
		this.toolbarHidden = hidden;
		this.toolbarEl?.toggleClass("is-hidden", hidden);
		this.thumbStripEl?.toggleClass("is-hidden", hidden || !this.plugin.settings.showThumbnailStrip);
		this.toolbarRevealTab?.toggleClass("is-shown", hidden);
	}

	private setToolbarHiddenIfEnabled(hidden: boolean) {
		if (hidden) { if (this.shouldAutoHideToolbar()) this.setToolbarHidden(true); }
		else if (this.toolbarHidden) this.setToolbarHidden(false);
	}

	// ---------- page type management ----------

	private setPageType(index: number, type: PageType) {
		const page = this.doc.pages[index];
		if (!page) return;
		page.type = type === "normal" ? undefined : type;
		if (type === "cover" && !page.coverInfo) page.coverInfo = { date: todayString() };
		if (type === "section" && page.sectionTitle === undefined) page.sectionTitle = "";
		this.markDirty();
		this.refreshPageTypeUI();
		this.rebuildPageOverlay(index);
		this.rebuildBuffer(index);
		this.paintPage(index);
		this.refreshAllContentsOverlays();
		this.refreshThumbTile(index);
	}

	private stampFirstEditDateIfNeeded(pageIndex: number): boolean {
		const page = this.doc.pages[pageIndex];
		if (!page || page.firstEditDate) return false;
		page.firstEditDate = todayString();
		return true;
	}

	// ---------- colour / cover / section popovers ----------

	private refreshColorBtn() {
		this.colorBtn.empty();
		this.colorBtn.style.background = this.currentColor;
		this.colorBtn.setText("");
	}

	private toggleColorPopover(e: MouseEvent) {
		if (this.colorPopoverEl) { this.closeColorPopover(); return; }
		e.stopPropagation();

		const pop = document.createElement("div");
		pop.addClass("ink-popover");

		const presetRow = pop.createDiv({ cls: "ink-popover-row" });
		PRESET_COLORS.forEach((c) => {
			const sw = presetRow.createEl("button", { cls: "ink-swatch" });
			sw.style.background = c;
			sw.onclick = () => this.applyColor(c);
		});

		const pinned = this.plugin.settings.pinnedColors;
		if (pinned.length > 0) {
			pop.createEl("div", { text: "Pinned", cls: "ink-popover-label" });
			const pinnedRow = pop.createDiv({ cls: "ink-popover-row" });
			pinned.forEach((c) => {
				const wrap = pinnedRow.createDiv({ cls: "ink-pinned-swatch-wrap" });
				const sw = wrap.createEl("button", { cls: "ink-swatch" });
				sw.style.background = c;
				sw.onclick = () => this.applyColor(c);
				const unpin = wrap.createEl("button", { cls: "ink-unpin-btn", text: "\u00d7" });
				unpin.onclick = (ev) => { ev.stopPropagation(); this.unpinColor(c); this.closeColorPopover(); this.toggleColorPopover(e); };
			});
		}

		if (this.recentColors.length > 0) {
			pop.createEl("div", { text: "Recent", cls: "ink-popover-label" });
			const recentRow = pop.createDiv({ cls: "ink-popover-row" });
			this.recentColors.forEach((c) => {
				const sw = recentRow.createEl("button", { cls: "ink-swatch" });
				sw.style.background = c;
				sw.onclick = () => this.applyColor(c);
			});
		}

		pop.createEl("div", { text: "Custom", cls: "ink-popover-label" });
		const customInput = pop.createEl("input", { type: "color" });
		customInput.value = this.currentColor;
		customInput.oninput = () => this.applyColor(customInput.value);

		const pinBtnRow = pop.createDiv({ cls: "ink-popover-row ink-popover-btn-row" });
		const pinBtn = pinBtnRow.createEl("button", { text: "\ud83d\udccc Pin current colour", cls: "ink-btn" });
		pinBtn.onclick = () => { this.pinColor(this.currentColor); this.closeColorPopover(); };

		this.positionAndShowPopover(pop, this.colorBtn);
		this.colorPopoverEl = pop;
	}

	private async pinColor(c: string) {
		const list = this.plugin.settings.pinnedColors;
		if (!list.includes(c)) {
			list.unshift(c);
			if (list.length > MAX_PINNED_COLORS) list.length = MAX_PINNED_COLORS;
			await this.plugin.saveSettings();
		}
	}

	private async unpinColor(c: string) {
		this.plugin.settings.pinnedColors = this.plugin.settings.pinnedColors.filter((x) => x !== c);
		await this.plugin.saveSettings();
	}

	private closeColorPopover() { this.colorPopoverEl?.remove(); this.colorPopoverEl = null; }

	private applyColor(c: string) {
		this.currentColor = c;
		this.userPickedColor = true;
		this.refreshColorBtn();
		this.pushRecentColor(c);

		if (this.selectedShape) {
			const shape = this.findShape(this.selectedShape.pageIndex, this.selectedShape.shapeId);
			if (shape) { shape.color = c; this.markDirty(); this.paintPage(this.selectedShape.pageIndex); }
		}
		if (this.selectedText) {
			const t = this.findText(this.selectedText.pageIndex, this.selectedText.textId);
			if (t) { t.color = c; this.markDirty(); this.paintPage(this.selectedText.pageIndex); }
		}
		this.refreshToolUI();
	}

	private pushRecentColor(c: string) {
		this.recentColors = [c, ...this.recentColors.filter((x) => x !== c)].slice(0, 6);
	}

	private openBackgroundPopover(e: MouseEvent) {
		this.closeColorPopover();
		e.stopPropagation();
		const pop = document.createElement("div");
		pop.addClass("ink-popover");
		pop.createEl("div", { text: "Background for this page", cls: "ink-popover-label" });
		const row = pop.createDiv({ cls: "ink-popover-row" });
		BG_PRESET_COLORS.forEach((c) => {
			const sw = row.createEl("button", { cls: "ink-swatch" });
			sw.style.background = c;
			sw.onclick = () => this.applyBackgroundColor(c);
		});
		pop.createEl("div", { text: "Custom", cls: "ink-popover-label" });
		const customInput = pop.createEl("input", { type: "color" });
		customInput.value = this.doc.pages[this.visiblePageIndex]?.backgroundColor ?? DEFAULT_BG;
		customInput.oninput = () => this.applyBackgroundColor(customInput.value);
		this.positionAndShowPopover(pop, e.target as HTMLElement);
	}

	private applyBackgroundColor(c: string) {
		const page = this.doc.pages[this.visiblePageIndex];
		if (!page) return;
		page.backgroundColor = c;
		this.markDirty();
		this.rebuildBuffer(this.visiblePageIndex);
		this.paintPage(this.visiblePageIndex);
		this.refreshThumbTile(this.visiblePageIndex);
	}

	private openCoverInfoPopover(e: MouseEvent) {
		this.closeColorPopover();
		e.stopPropagation();
		const index = this.visiblePageIndex;
		const page = this.doc.pages[index];
		const info = page.coverInfo ?? {};

		const pop = document.createElement("div");
		pop.addClass("ink-popover", "ink-cover-popover");
		pop.createEl("div", { text: "Cover page details", cls: "ink-popover-label" });

		const makeField = (label: string, value: string) => {
			pop.createEl("label", { text: label, cls: "ink-field-label" });
			const input = pop.createEl("input", { type: "text" }) as HTMLInputElement;
			input.value = value;
			input.addClass("ink-title-input");
			return input;
		};

		const titleInput = makeField("Title", info.title ?? "");
		const authorInput = makeField("Author", info.author ?? "");
		const dateInput = makeField("Date", info.date ?? "");
		const volumeInput = makeField("Volume / Notebook No.", info.volume ?? "");
		const projectInput = makeField("Project", info.project ?? "");

		const btnRow = pop.createDiv({ cls: "ink-popover-row ink-popover-btn-row" });
		const saveBtn = btnRow.createEl("button", { text: "Save", cls: "ink-btn" });
		saveBtn.onclick = () => {
			this.setCoverInfo(index, {
				title: titleInput.value.trim() || undefined,
				author: authorInput.value.trim() || undefined,
				date: dateInput.value.trim() || undefined,
				volume: volumeInput.value.trim() || undefined,
				project: projectInput.value.trim() || undefined,
			});
			pop.remove();
		};
		const clearBtn = btnRow.createEl("button", { text: "Clear all", cls: "ink-btn" });
		clearBtn.onclick = () => { this.setCoverInfo(index, {}); pop.remove(); };

		this.positionAndShowPopover(pop, e.target as HTMLElement);
		window.setTimeout(() => titleInput.focus(), 0);
	}

	private setCoverInfo(index: number, info: CoverInfo) {
		const page = this.doc.pages[index];
		if (!page) return;
		page.coverInfo = info;
		this.markDirty();
		this.rebuildBuffer(index);
		this.paintPage(index);
		this.refreshAllContentsOverlays();
		this.refreshThumbTile(index);
	}

	private openSectionTitlePopover(e: MouseEvent) {
		this.closeColorPopover();
		e.stopPropagation();
		const index = this.visiblePageIndex;
		const pop = document.createElement("div");
		pop.addClass("ink-popover");
		pop.createEl("div", { text: "Section title", cls: "ink-popover-label" });
		const input = pop.createEl("input", { type: "text" }) as HTMLInputElement;
		input.value = this.doc.pages[index]?.sectionTitle ?? "";
		input.placeholder = "e.g. Section 3 \u2013 Propulsion";
		input.addClass("ink-title-input");
		const btnRow = pop.createDiv({ cls: "ink-popover-row ink-popover-btn-row" });
		const saveBtn = btnRow.createEl("button", { text: "Save", cls: "ink-btn" });
		saveBtn.onclick = () => { this.setSectionTitle(index, input.value.trim()); pop.remove(); };
		const clearBtn = btnRow.createEl("button", { text: "Clear", cls: "ink-btn" });
		clearBtn.onclick = () => { this.setSectionTitle(index, ""); pop.remove(); };
		this.positionAndShowPopover(pop, e.target as HTMLElement);
		window.setTimeout(() => input.focus(), 0);
	}

	private setSectionTitle(index: number, title: string) {
		const page = this.doc.pages[index];
		if (!page) return;
		page.sectionTitle = title;
		this.markDirty();
		this.rebuildBuffer(index);
		this.paintPage(index);
		this.refreshAllContentsOverlays();
		this.refreshThumbTile(index);
	}

	private openExportPopover(e: MouseEvent) {
		this.closeColorPopover();
		e.stopPropagation();
		const pop = document.createElement("div");
		pop.addClass("ink-popover");
		pop.createEl("div", { text: "Export to PDF", cls: "ink-popover-label" });
		const row = pop.createDiv({ cls: "ink-popover-row ink-popover-btn-row" });
		const pageBtn = row.createEl("button", { text: "This page", cls: "ink-btn" });
		pageBtn.onclick = () => { pop.remove(); this.exportToPdf("page"); };
		const allBtn = row.createEl("button", { text: "Whole notebook", cls: "ink-btn" });
		allBtn.onclick = () => { pop.remove(); this.exportToPdf("notebook"); };
		this.positionAndShowPopover(pop, e.target as HTMLElement);
	}

	private positionAndShowPopover(pop: HTMLElement, anchor: HTMLElement) {
		document.body.appendChild(pop);
		const rect = anchor.getBoundingClientRect();
		pop.style.top = rect.bottom + 6 + "px";
		pop.style.left = Math.min(rect.left, window.innerWidth - 280) + "px";

		const onOutsideClick = (ev: MouseEvent) => {
			if (pop.contains(ev.target as Node)) return;
			pop.remove();
			document.removeEventListener("pointerdown", onOutsideClick);
		};
		window.setTimeout(() => document.addEventListener("pointerdown", onOutsideClick), 0);
	}

	// ---------- paging: finger-only swipe/pinch/pan, plus toolbar arrows ----------

	private setupSwipeNavigation() {
		const el = this.scrollEl;
		el.style.touchAction = "none";

		el.addEventListener("pointerdown", (e: PointerEvent) => {
			if (e.pointerType !== "touch") return;
			this.activeTouchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

			if (this.activeTouchPointers.size === 2) {
				this.touchDrag = null;
				this.panDrag = null;
				const pts = Array.from(this.activeTouchPointers.values());
				const entry = this.pages.find((p) => p.index === this.visiblePageIndex);
				if (entry) {
					this.pinchState = {
						startDist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y),
						startMidX: (pts[0].x + pts[1].x) / 2, startMidY: (pts[0].y + pts[1].y) / 2,
						startZoom: entry.zoom, startPanX: entry.panX, startPanY: entry.panY,
					};
				}
				return;
			}

			if (this.activeTouchPointers.size === 1) {
				const entry = this.pages.find((p) => p.index === this.visiblePageIndex);
				if (entry && entry.zoom > 1.02) {
					this.panDrag = { pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, startPanX: entry.panX, startPanY: entry.panY };
				} else {
					this.touchDrag = { pointerId: e.pointerId, startX: e.clientX, startScrollLeft: el.scrollLeft, moved: false };
				}
			}
		});

		el.addEventListener("pointermove", (e: PointerEvent) => {
			if (!this.activeTouchPointers.has(e.pointerId)) return;
			this.activeTouchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

			if (this.pinchState && this.activeTouchPointers.size === 2) {
				const pts = Array.from(this.activeTouchPointers.values());
				const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
				const midX = (pts[0].x + pts[1].x) / 2, midY = (pts[0].y + pts[1].y) / 2;
				const entry = this.pages.find((p) => p.index === this.visiblePageIndex);
				if (entry && this.pinchState.startDist > 0) {
					const newZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.pinchState.startZoom * (dist / this.pinchState.startDist)));
					entry.panX = this.pinchState.startPanX + (midX - this.pinchState.startMidX);
					entry.panY = this.pinchState.startPanY + (midY - this.pinchState.startMidY);
					entry.zoom = newZoom;
					this.clampPan(entry);
					this.applyZoomTransform(entry);
					this.refreshToolUI();
				}
				return;
			}

			if (this.panDrag && e.pointerId === this.panDrag.pointerId) {
				const entry = this.pages.find((p) => p.index === this.visiblePageIndex);
				if (entry) {
					entry.panX = this.panDrag.startPanX + (e.clientX - this.panDrag.startX);
					entry.panY = this.panDrag.startPanY + (e.clientY - this.panDrag.startY);
					this.clampPan(entry);
					this.applyZoomTransform(entry);
				}
				return;
			}

			if (!this.touchDrag || e.pointerId !== this.touchDrag.pointerId) return;
			const dx = e.clientX - this.touchDrag.startX;
			if (Math.abs(dx) > SWIPE_MOVE_THRESHOLD) this.touchDrag.moved = true;
			el.scrollLeft = this.touchDrag.startScrollLeft - dx;
		});

		const endDrag = (e: PointerEvent) => {
			this.activeTouchPointers.delete(e.pointerId);

			if (this.pinchState && this.activeTouchPointers.size < 2) this.pinchState = null;
			if (this.panDrag && e.pointerId === this.panDrag.pointerId) this.panDrag = null;
			if (this.touchDrag && e.pointerId === this.touchDrag.pointerId) {
				this.touchDrag = null;
				if (this.activeTouchPointers.size === 0) this.snapToNearestPage();
			}
		};
		el.addEventListener("pointerup", endDrag);
		el.addEventListener("pointercancel", endDrag);
	}

	private clampPan(entry: PageEntry) {
		const overflowX = ((entry.zoom - 1) * entry.pageBox.clientWidth) / 2 || 0;
		const overflowY = ((entry.zoom - 1) * entry.pageBox.clientHeight) / 2 || 0;
		entry.panX = Math.max(-overflowX, Math.min(overflowX, entry.panX));
		entry.panY = Math.max(-overflowY, Math.min(overflowY, entry.panY));
	}

	private applyZoomTransform(entry: PageEntry) {
		entry.pageBox.style.transform = `translate(${entry.panX}px, ${entry.panY}px) scale(${entry.zoom})`;
	}

	private resetZoom(pageIndex: number) {
		const entry = this.pages.find((p) => p.index === pageIndex);
		if (!entry) return;
		entry.zoom = 1; entry.panX = 0; entry.panY = 0;
		this.applyZoomTransform(entry);
		this.refreshToolUI();
	}

	private snapToNearestPage() {
		const slideWidth = this.scrollEl.clientWidth || 1;
		const index = Math.round(this.scrollEl.scrollLeft / slideWidth);
		this.snapToPage(index, true);
	}

	private snapToPage(index: number, animate: boolean) {
		const clamped = Math.max(0, Math.min(this.doc.pages.length - 1, index));
		if (clamped !== this.visiblePageIndex) this.resetZoom(this.visiblePageIndex);
		const slideWidth = this.scrollEl.clientWidth;
		this.scrollEl.scrollTo({ left: clamped * slideWidth, behavior: animate ? "smooth" : "auto" });
		this.visiblePageIndex = clamped;
		this.updatePageIndicator();
		this.refreshPageTypeUI();
		this.highlightThumbTile(clamped);
	}

	private insertPageAfterCurrent() {
		const insertAt = this.visiblePageIndex + 1;
		this.doc.pages.splice(insertAt, 0, makeBlankPage());
		this.markDirty();
		this.visiblePageIndex = insertAt;
		this.buildLayout();
	}

	private jumpToContentsPage() {
		const index = this.doc.pages.findIndex((p) => p.type === "contents");
		if (index === -1) { new Notice("No table of contents page in this notebook yet. Set a page's type to \"Table of contents\" first.", 3000); return; }
		this.snapToPage(index, true);
	}

	// ---------- canvas / page management ----------

	private addPageCanvas(pageIndex: number) {
		const wrapper = this.scrollEl.createDiv({ cls: "ink-page-wrap" });
		wrapper.dataset.pageIndex = String(pageIndex);

		const pageBox = wrapper.createDiv({ cls: "ink-page-box" });
		const canvas = pageBox.createEl("canvas", { cls: "ink-canvas tool-pen" });
		canvas.style.touchAction = "none";

		const dpr = window.devicePixelRatio || 1;
		const w = this.doc.pageWidth;
		const h = this.doc.pageHeight;
		canvas.width = w * dpr;
		canvas.height = h * dpr;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;
		ctx.scale(dpr, dpr);

		const buffer = document.createElement("canvas");
		buffer.width = w * dpr;
		buffer.height = h * dpr;
		const bufferCtx = buffer.getContext("2d");
		if (!bufferCtx) return;
		bufferCtx.scale(dpr, dpr);

		const entry: PageEntry = { wrapper, pageBox, canvas, ctx, buffer, bufferCtx, overlayEl: null, index: pageIndex, zoom: 1, panX: 0, panY: 0 };
		this.pages.push(entry);

		this.fitCanvasToViewport(entry);
		this.setupPointerEvents(entry);
		this.rebuildBuffer(pageIndex);
		this.paintPage(pageIndex);
		this.rebuildPageOverlay(pageIndex);
	}

	private fitCanvasToViewport(entry: PageEntry) {
		const containerW = this.scrollEl.clientWidth - PAGE_PADDING * 2;
		const containerH = this.scrollEl.clientHeight - PAGE_PADDING * 2;
		if (containerW <= 0 || containerH <= 0) return;
		const scale = Math.min(containerW / this.doc.pageWidth, containerH / this.doc.pageHeight);
		entry.pageBox.style.width = Math.round(this.doc.pageWidth * scale) + "px";
		entry.pageBox.style.height = Math.round(this.doc.pageHeight * scale) + "px";
	}

	private pageBoxScale(entry: PageEntry): number {
		return entry.pageBox.clientWidth / this.doc.pageWidth || 1;
	}

	private setupPointerEvents(entry: PageEntry) {
		const el = entry.canvas;

		el.addEventListener("pointerdown", (e: PointerEvent) => {
			if (e.pointerType === "touch") return;
			e.preventDefault();
			this.closeColorPopover();
			el.setPointerCapture(e.pointerId);
			const { x, y } = this.toCanvasCoords(el, e);
			const pressure = e.pressure > 0 ? e.pressure : 0.5;

			if (this.tool === "eraser") { this.eraseAt(entry, x, y); return; }
			if (this.tool === "select") { this.beginSelectInteraction(entry, x, y); return; }
			if (this.tool === "lasso") { this.beginLassoInteraction(entry, x, y); return; }
			if (this.tool === "text") { this.openTextEditor(entry, x, y, null); return; }

			if (this.tool === "line" || this.tool === "rect" || this.tool === "ellipse") {
				this.draftShapePageIndex = entry.index;
				this.draftShape = { id: this.makeId(), type: this.tool, x1: x, y1: y, x2: x, y2: y, color: this.currentColor, strokeWidth: this.currentSize, dashed: this.tool === "line" ? this.dashedLine : false };
				this.setToolbarHiddenIfEnabled(true);
				return;
			}

			this.activePageIndex = entry.index;
			let startX = x, startY = y;
			const page = this.doc.pages[entry.index];
			if (page.ruler) {
				const d = distanceToRulerLine(x, y, page.ruler);
				if (d <= RULER_SNAP_DIST) { this.activeStrokeRulerSnap = page.ruler; const proj = projectOntoRuler(x, y, page.ruler); startX = proj.x; startY = proj.y; }
				else this.activeStrokeRulerSnap = null;
			} else this.activeStrokeRulerSnap = null;

			this.activeStroke = { tool: this.tool as FreehandTool, points: [this.roundPoint(startX, startY, pressure)], color: this.currentColor, size: this.currentSize };
			this.setToolbarHiddenIfEnabled(true);
		});

		el.addEventListener("pointermove", (e: PointerEvent) => {
			if (e.pointerType === "touch") return;
			e.preventDefault();

			if (this.tool === "eraser" && e.buttons > 0) { const { x, y } = this.toCanvasCoords(el, e); this.eraseAt(entry, x, y); return; }

			if (this.rulerDrag && this.rulerDrag.pageIndex === entry.index && e.buttons > 0) { const { x, y } = this.toCanvasCoords(el, e); this.updateRulerDrag(entry.index, x, y); this.scheduleLiveRender(entry.index); return; }
			if (this.imageDragState && this.imageDragState.pageIndex === entry.index && e.buttons > 0) { const { x, y } = this.toCanvasCoords(el, e); this.updateImageDrag(x, y); this.scheduleLiveRender(entry.index); return; }
			if (this.textDragState && this.textDragState.pageIndex === entry.index && e.buttons > 0) { const { x, y } = this.toCanvasCoords(el, e); this.updateTextDrag(x, y); this.scheduleLiveRender(entry.index); return; }
			if (this.dragState && this.dragState.pageIndex === entry.index && e.buttons > 0) { const { x, y } = this.toCanvasCoords(el, e); this.updateDrag(x, y); this.scheduleLiveRender(entry.index); return; }
			if (this.lassoDrag && this.lassoDrag.pageIndex === entry.index && e.buttons > 0) { const { x, y } = this.toCanvasCoords(el, e); this.lassoDrag.dx = x - this.lassoDrag.startX; this.lassoDrag.dy = y - this.lassoDrag.startY; this.scheduleLiveRender(entry.index); return; }
			if (this.draftLasso && this.draftLasso.pageIndex === entry.index && e.buttons > 0) { const { x, y } = this.toCanvasCoords(el, e); this.draftLasso.points.push({ x, y }); this.scheduleLiveRender(entry.index); return; }
			if (this.draftShape && this.draftShapePageIndex === entry.index && e.buttons > 0) { const { x, y } = this.toCanvasCoords(el, e); this.draftShape.x2 = x; this.draftShape.y2 = y; this.applyDrawingConstraints(this.draftShape); this.scheduleLiveRender(entry.index); return; }

			if (!this.activeStroke || this.activePageIndex !== entry.index) return;
			const events = (e as any).getCoalescedEvents ? (e as any).getCoalescedEvents() : [e];
			const pts = this.activeStroke.points;
			for (const ev of events) {
				let { x, y } = this.toCanvasCoords(el, ev);
				const pressure = ev.pressure > 0 ? ev.pressure : 0.5;
				if (this.activeStrokeRulerSnap) { const proj = projectOntoRuler(x, y, this.activeStrokeRulerSnap); x = proj.x; y = proj.y; }
				const last = pts[pts.length - 1];
				if (last && Math.hypot(x - last.x, y - last.y) < MIN_POINT_DISTANCE) continue;
				pts.push(this.roundPoint(x, y, pressure));
			}
			this.scheduleLiveRender(entry.index);
		});

		const endStroke = (e: PointerEvent) => {
			if (e.pointerType === "touch") return;
			this.setToolbarHiddenIfEnabled(false);

			if (this.rulerDrag && this.rulerDrag.pageIndex === entry.index) { this.rulerDrag = null; this.markDirty(); }
			if (this.imageDragState && this.imageDragState.pageIndex === entry.index) { this.imageDragState = null; this.markDirty(); }
			if (this.textDragState && this.textDragState.pageIndex === entry.index) { this.textDragState = null; this.markDirty(); }
			if (this.dragState && this.dragState.pageIndex === entry.index) { this.dragState = null; this.markDirty(); }
			if (this.lassoDrag && this.lassoDrag.pageIndex === entry.index) this.commitLassoDrag();
			if (this.draftLasso && this.draftLasso.pageIndex === entry.index) this.finishLassoPath(entry.index);

			if (this.draftShape && this.draftShapePageIndex === entry.index) {
				const s = this.draftShape;
				const moved = Math.hypot(s.x2 - s.x1, s.y2 - s.y1) > 4;
				if (moved) {
					this.doc.pages[entry.index].shapes.push(s);
					this.markDirty();
					const firstStamp = this.stampFirstEditDateIfNeeded(entry.index);
					if (firstStamp) this.rebuildBuffer(entry.index);
				}
				this.draftShape = null;
				this.draftShapePageIndex = null;
			}

			if (this.activeStroke && this.activePageIndex === entry.index && this.activeStroke.points.length > 1) {
				this.doc.pages[entry.index].strokes.push(this.activeStroke);
				this.markDirty();
				const firstStamp = this.stampFirstEditDateIfNeeded(entry.index);
				if (firstStamp) this.rebuildBuffer(entry.index);
				else drawFreehandStroke(entry.bufferCtx, this.activeStroke);
				this.refreshThumbTile(entry.index);
			}
			this.activeStroke = null;
			this.activePageIndex = null;
			this.activeStrokeRulerSnap = null;
			this.paintPage(entry.index);
		};

		el.addEventListener("pointerup", endStroke);
		el.addEventListener("pointercancel", endStroke);
	}

	private makeId(): string { return "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
	private roundPoint(x: number, y: number, pressure: number): InkPoint { return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, pressure: Math.round(pressure * 100) / 100 }; }

	private toCanvasCoords(canvas: HTMLCanvasElement, e: PointerEvent | { clientX: number; clientY: number }) {
		const rect = canvas.getBoundingClientRect();
		const scaleX = this.doc.pageWidth / rect.width;
		const scaleY = this.doc.pageHeight / rect.height;
		return { x: (e.clientX - rect.left) * scaleX, y: (e.clientY - rect.top) * scaleY };
	}

	private eraseAt(entry: PageEntry, x: number, y: number) {
		const page = this.doc.pages[entry.index];
		const threshold = 12;
		const before = page.strokes.length;
		page.strokes = page.strokes.filter((stroke) => !stroke.points.some((p) => Math.hypot(p.x - x, p.y - y) < threshold));
		if (page.strokes.length !== before) { this.markDirty(); this.rebuildBuffer(entry.index); this.paintPage(entry.index); this.refreshThumbTile(entry.index); }
	}

	private undo() {
		const index = this.visiblePageIndex;
		const page = this.doc.pages[index];
		if (!page) return;
		if (page.texts.length > 0 && this.selectedText?.pageIndex === index) {
			page.texts = page.texts.filter((t) => t.id !== this.selectedText!.textId);
			this.setSelectedText(null); this.markDirty(); this.paintPage(index);
		} else if (page.shapes.length > 0) {
			page.shapes.pop(); this.setSelectedShape(null); this.markDirty(); this.paintPage(index);
		} else if (page.strokes.length > 0) {
			page.strokes.pop(); this.markDirty(); this.rebuildBuffer(index); this.paintPage(index);
		}
		this.refreshThumbTile(index);
	}

	private markDirty() { this.requestSave(); }

	private handlePossibleDoubleTap(e: PointerEvent) {
		if (e.pointerType !== "touch") return;
		const now = Date.now();
		const dx = e.clientX - this.lastTapX;
		const dy = e.clientY - this.lastTapY;
		const isDoubleTap = now - this.lastTapTime < 300 && Math.hypot(dx, dy) < 40;
		if (isDoubleTap) { this.lastTapTime = 0; this.undo(); new Notice("Undo", 800); }
		else { this.lastTapTime = now; this.lastTapX = e.clientX; this.lastTapY = e.clientY; }
	}

	// ---------- shape / text / image selection ----------

	private findShape(pageIndex: number, shapeId: string): ShapeObject | undefined { return this.doc.pages[pageIndex]?.shapes.find((s) => s.id === shapeId); }
	private findText(pageIndex: number, textId: string): TextObject | undefined { return this.doc.pages[pageIndex]?.texts.find((t) => t.id === textId); }
	private findImage(pageIndex: number, imageId: string): ImageObject | undefined { return this.doc.pages[pageIndex]?.images.find((i) => i.id === imageId); }

	private setSelectedShape(sel: { pageIndex: number; shapeId: string } | null) {
		this.selectedShape = sel;
		if (sel) {
			const shape = this.findShape(sel.pageIndex, sel.shapeId);
			if (shape) { this.currentColor = shape.color; this.currentSize = shape.strokeWidth; this.dashedLine = shape.dashed; this.refreshColorBtn(); this.dashedToggleEl.toggleClass("is-active", shape.dashed); }
		}
		this.refreshToolUI();
	}

	private setSelectedText(sel: { pageIndex: number; textId: string } | null) {
		this.selectedText = sel;
		if (sel) { const t = this.findText(sel.pageIndex, sel.textId); if (t) { this.currentColor = t.color; this.refreshColorBtn(); } }
		this.refreshToolUI();
	}

	private setSelectedImage(sel: { pageIndex: number; imageId: string } | null) { this.selectedImage = sel; this.refreshToolUI(); }

	private deleteSelectedShape() {
		if (!this.selectedShape) return;
		const { pageIndex, shapeId } = this.selectedShape;
		this.doc.pages[pageIndex].shapes = this.doc.pages[pageIndex].shapes.filter((s) => s.id !== shapeId);
		this.markDirty(); this.setSelectedShape(null); this.paintPage(pageIndex);
	}

	private deleteSelectedText() {
		if (!this.selectedText) return;
		const { pageIndex, textId } = this.selectedText;
		this.doc.pages[pageIndex].texts = this.doc.pages[pageIndex].texts.filter((t) => t.id !== textId);
		this.markDirty(); this.setSelectedText(null); this.paintPage(pageIndex);
	}

	private deleteSelectedImage() {
		if (!this.selectedImage) return;
		const { pageIndex, imageId } = this.selectedImage;
		this.doc.pages[pageIndex].images = this.doc.pages[pageIndex].images.filter((i) => i.id !== imageId);
		this.markDirty(); this.setSelectedImage(null); this.paintPage(pageIndex);
	}

	private editSelectedText(e: MouseEvent) {
		if (!this.selectedText) return;
		const entry = this.pages.find((p) => p.index === this.selectedText!.pageIndex);
		const t = this.findText(this.selectedText.pageIndex, this.selectedText.textId);
		if (!entry || !t) return;
		this.openTextEditor(entry, t.x, t.y, t);
	}

	private beginSelectInteraction(entry: PageEntry, x: number, y: number) {
		const page = this.doc.pages[entry.index];

		if (page.ruler) {
			const handle = rulerHandlePos(page.ruler);
			if (Math.hypot(x - handle.x, y - handle.y) < HANDLE_RADIUS) { this.rulerDrag = { pageIndex: entry.index, mode: "rotate", startX: x, startY: y, orig: { ...page.ruler } }; return; }
			if (isPointOnRuler(x, y, page.ruler)) { this.rulerDrag = { pageIndex: entry.index, mode: "move", startX: x, startY: y, orig: { ...page.ruler } }; return; }
		}

		if (this.selectedShape && this.selectedShape.pageIndex === entry.index) {
			const shape = this.findShape(entry.index, this.selectedShape.shapeId);
			if (shape && Math.hypot(x - shape.x2, y - shape.y2) < HANDLE_RADIUS) { this.dragState = { pageIndex: entry.index, shapeId: shape.id, mode: "resize", startX: x, startY: y, orig: { x1: shape.x1, y1: shape.y1, x2: shape.x2, y2: shape.y2 } }; return; }
		}
		if (this.selectedImage && this.selectedImage.pageIndex === entry.index) {
			const img = this.findImage(entry.index, this.selectedImage.imageId);
			if (img) {
				const handleX = img.x + img.width, handleY = img.y + img.height;
				if (Math.hypot(x - handleX, y - handleY) < HANDLE_RADIUS) { this.imageDragState = { pageIndex: entry.index, imageId: img.id, mode: "resize", startX: x, startY: y, orig: { x: img.x, y: img.y, width: img.width, height: img.height } }; return; }
			}
		}

		const hitText = hitTestTexts(page.texts, x, y);
		if (hitText) {
			this.setSelectedShape(null); this.setSelectedImage(null);
			this.setSelectedText({ pageIndex: entry.index, textId: hitText.id });
			this.textDragState = { pageIndex: entry.index, textId: hitText.id, startX: x, startY: y, origX: hitText.x, origY: hitText.y };
			this.paintPage(entry.index); return;
		}

		const hitImage = hitTestImages(page.images, x, y);
		if (hitImage) {
			this.setSelectedShape(null); this.setSelectedText(null);
			this.setSelectedImage({ pageIndex: entry.index, imageId: hitImage.id });
			this.imageDragState = { pageIndex: entry.index, imageId: hitImage.id, mode: "move", startX: x, startY: y, orig: { x: hitImage.x, y: hitImage.y, width: hitImage.width, height: hitImage.height } };
			this.paintPage(entry.index); return;
		}

		const hitShape = hitTestShapes(page.shapes, x, y);
		if (hitShape) {
			this.setSelectedText(null); this.setSelectedImage(null);
			this.setSelectedShape({ pageIndex: entry.index, shapeId: hitShape.id });
			this.dragState = { pageIndex: entry.index, shapeId: hitShape.id, mode: "move", startX: x, startY: y, orig: { x1: hitShape.x1, y1: hitShape.y1, x2: hitShape.x2, y2: hitShape.y2 } };
		} else {
			this.setSelectedShape(null); this.setSelectedText(null); this.setSelectedImage(null);
		}
		this.paintPage(entry.index);
	}

	private updateDrag(x: number, y: number) {
		if (!this.dragState) return;
		const shape = this.findShape(this.dragState.pageIndex, this.dragState.shapeId);
		if (!shape) return;
		const dx = x - this.dragState.startX, dy = y - this.dragState.startY;
		const o = this.dragState.orig;
		if (this.dragState.mode === "move") { shape.x1 = o.x1 + dx; shape.y1 = o.y1 + dy; shape.x2 = o.x2 + dx; shape.y2 = o.y2 + dy; }
		else { shape.x2 = o.x2 + dx; shape.y2 = o.y2 + dy; this.applyDrawingConstraints(shape); }
	}

	private updateTextDrag(x: number, y: number) {
		if (!this.textDragState) return;
		const t = this.findText(this.textDragState.pageIndex, this.textDragState.textId);
		if (!t) return;
		t.x = this.textDragState.origX + (x - this.textDragState.startX);
		t.y = this.textDragState.origY + (y - this.textDragState.startY);
	}

	private updateImageDrag(x: number, y: number) {
		if (!this.imageDragState) return;
		const img = this.findImage(this.imageDragState.pageIndex, this.imageDragState.imageId);
		if (!img) return;
		const dx = x - this.imageDragState.startX, dy = y - this.imageDragState.startY;
		const o = this.imageDragState.orig;
		if (this.imageDragState.mode === "move") { img.x = o.x + dx; img.y = o.y + dy; }
		else { img.width = Math.max(20, o.width + dx); img.height = Math.max(20, o.height + dy); }
	}

	private applyDrawingConstraints(shape: ShapeObject) {
		if (shape.type === "line") maybeConstrainLineAngle(shape, this.straightLock);
		else maybeConstrainSquare(shape, this.equalLock);
	}

	// ---------- text tool ----------

	private openTextEditor(entry: PageEntry, pageX: number, pageY: number, existing: TextObject | null) {
		this.textEditorEl?.remove(); this.textEditorEl = null;
		const scale = this.pageBoxScale(entry);
		const fontSize = existing?.fontSize ?? DEFAULT_TEXT_FONT_SIZE;

		const editor = entry.pageBox.createEl("textarea", { cls: "ink-text-editor" }) as HTMLTextAreaElement;
		editor.value = existing?.text ?? "";
		editor.style.left = pageX * scale + "px";
		editor.style.top = pageY * scale + "px";
		editor.style.fontSize = fontSize * scale + "px";
		editor.style.color = existing?.color ?? this.currentColor;
		this.textEditorEl = editor;

		const commit = () => {
			editor.removeEventListener("blur", commit);
			this.commitTextEdit(entry, pageX, pageY, existing, editor.value);
			editor.remove();
			if (this.textEditorEl === editor) this.textEditorEl = null;
		};
		editor.addEventListener("blur", commit);
		editor.addEventListener("keydown", (ke: KeyboardEvent) => { if (ke.key === "Escape") { editor.value = existing?.text ?? ""; editor.blur(); } });
		window.setTimeout(() => editor.focus(), 0);
	}

	private commitTextEdit(entry: PageEntry, pageX: number, pageY: number, existing: TextObject | null, value: string) {
		const text = value.replace(/\s+$/g, "");
		const page = this.doc.pages[entry.index];

		if (!text.trim()) {
			if (existing) { page.texts = page.texts.filter((t) => t.id !== existing.id); this.setSelectedText(null); this.markDirty(); this.paintPage(entry.index); }
			return;
		}

		const fontSize = existing?.fontSize ?? DEFAULT_TEXT_FONT_SIZE;
		const { width, height } = measureMultilineText(text, fontSize);

		if (existing) { existing.text = text; existing.width = width; existing.height = height; }
		else {
			const obj: TextObject = { id: this.makeId(), x: pageX, y: pageY, text, color: this.currentColor, fontSize, width, height };
			page.texts.push(obj);
			this.setSelectedText({ pageIndex: entry.index, textId: obj.id });
		}
		this.markDirty();
		const firstStamp = this.stampFirstEditDateIfNeeded(entry.index);
		if (firstStamp) this.rebuildBuffer(entry.index);
		this.paintPage(entry.index);
		this.refreshThumbTile(entry.index);
	}

	// ---------- image insertion ----------

	private handleImageFileSelected() {
		const file = this.imageFileInput.files?.[0];
		this.imageFileInput.value = "";
		if (!file) return;
		const reader = new FileReader();
		reader.onload = () => {
			const dataUrl = reader.result as string;
			const img = new Image();
			img.onload = () => {
				const page = this.doc.pages[this.visiblePageIndex];
				const maxW = this.doc.pageWidth * 0.6;
				const scale = Math.min(1, maxW / img.naturalWidth);
				const width = img.naturalWidth * scale, height = img.naturalHeight * scale;
				const obj: ImageObject = { id: this.makeId(), x: (this.doc.pageWidth - width) / 2, y: (this.doc.pageHeight - height) / 2, width, height, dataUrl };
				page.images.push(obj);
				this.imageCache.set(obj.id, img);
				this.markDirty();
				const firstStamp = this.stampFirstEditDateIfNeeded(this.visiblePageIndex);
				if (firstStamp) this.rebuildBuffer(this.visiblePageIndex);
				this.tool = "select";
				this.setSelectedImage({ pageIndex: this.visiblePageIndex, imageId: obj.id });
				this.paintPage(this.visiblePageIndex);
				this.refreshThumbTile(this.visiblePageIndex);
			};
			img.src = dataUrl;
		};
		reader.readAsDataURL(file);
	}

	private getOrLoadImage(obj: ImageObject): HTMLImageElement {
		let img = this.imageCache.get(obj.id);
		if (!img) {
			img = new Image();
			img.src = obj.dataUrl;
			this.imageCache.set(obj.id, img);
			img.onload = () => { for (const entry of this.pages) { if (this.doc.pages[entry.index]?.images.some((i) => i.id === obj.id)) this.paintPage(entry.index); } };
		}
		return img;
	}

	private ensureImageLoaded(obj: ImageObject): Promise<HTMLImageElement> {
		return new Promise((resolve) => {
			const cached = this.imageCache.get(obj.id);
			if (cached && cached.complete && cached.naturalWidth > 0) { resolve(cached); return; }
			const img = new Image();
			img.onload = () => { this.imageCache.set(obj.id, img); resolve(img); };
			img.src = obj.dataUrl;
		});
	}

	private getOrLoadBackdrop(dataUrl: string, pageIndex: number): HTMLImageElement {
		let img = this.backdropCache.get(dataUrl);
		if (!img) {
			img = new Image();
			img.src = dataUrl;
			this.backdropCache.set(dataUrl, img);
			img.onload = () => { this.rebuildBuffer(pageIndex); this.paintPage(pageIndex); this.refreshThumbTile(pageIndex); };
		}
		return img;
	}

	private ensureBackdropLoaded(dataUrl: string): Promise<HTMLImageElement> {
		return new Promise((resolve) => {
			const cached = this.backdropCache.get(dataUrl);
			if (cached && cached.complete && cached.naturalWidth > 0) { resolve(cached); return; }
			const img = new Image();
			img.onload = () => { this.backdropCache.set(dataUrl, img); resolve(img); };
			img.src = dataUrl;
		});
	}

	// ---------- PDF lecture-slide import ----------

	private async handlePdfFileSelected() {
		const file = this.pdfFileInput.files?.[0];
		this.pdfFileInput.value = "";
		if (!file) return;

		new Notice("Opening PDF\u2026", 1500);
		try {
			const arrayBuffer = await file.arrayBuffer();
			const pdfDoc: PDFDocumentProxy = await this.plugin.pdfjsLib.getDocument({ data: arrayBuffer }).promise;
			const modal = new PdfImportModal(this.app, pdfDoc, (pageNumbers) => this.importPdfPages(pdfDoc, pageNumbers));
			modal.open();
		} catch (e) {
			new Notice("Could not open that PDF: " + e, 4000);
		}
	}

	private async importPdfPages(pdfDoc: PDFDocumentProxy, pageNumbers: number[]) {
		new Notice(`Importing ${pageNumbers.length} page${pageNumbers.length > 1 ? "s" : ""}\u2026`, 2500);
		const scale = this.plugin.settings.pdfImportQuality;
		let insertAt = this.visiblePageIndex + 1;
		let firstInserted = -1;

		for (const pageNum of pageNumbers) {
			try {
				const page = await pdfDoc.getPage(pageNum);
				const viewport = page.getViewport({ scale: scale * 1.5 });
				const canvas = document.createElement("canvas");
				canvas.width = viewport.width;
				canvas.height = viewport.height;
				const ctx = canvas.getContext("2d");
				if (!ctx) continue;
				await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;
				const dataUrl = canvas.toDataURL("image/png");

				this.doc.pages.splice(insertAt, 0, { strokes: [], shapes: [], texts: [], images: [], backgroundColor: "#ffffff", backdropImage: dataUrl });
				if (firstInserted === -1) firstInserted = insertAt;
				insertAt++;
			} catch (e) {
				// Skip a page that fails to render rather than aborting the whole import.
			}
		}

		this.markDirty();
		if (firstInserted !== -1) {
			this.visiblePageIndex = firstInserted;
			this.buildLayout();
			new Notice(`Imported ${pageNumbers.length} page${pageNumbers.length > 1 ? "s" : ""}`, 2500);
		} else {
			new Notice("Import failed \u2013 no pages could be rendered.", 3000);
		}
	}

	// ---------- ruler ----------

	private toggleRuler() {
		const page = this.doc.pages[this.visiblePageIndex];
		if (!page) return;
		if (page.ruler) page.ruler = undefined;
		else { page.ruler = { x: this.doc.pageWidth / 2, y: this.doc.pageHeight / 2, angle: 0 }; this.tool = "select"; this.refreshToolUI(); }
		this.markDirty(); this.refreshPageTypeUI(); this.paintPage(this.visiblePageIndex);
	}

	private updateRulerDrag(pageIndex: number, x: number, y: number) {
		if (!this.rulerDrag) return;
		const page = this.doc.pages[pageIndex];
		if (!page.ruler) return;
		if (this.rulerDrag.mode === "move") { page.ruler.x = this.rulerDrag.orig.x + (x - this.rulerDrag.startX); page.ruler.y = this.rulerDrag.orig.y + (y - this.rulerDrag.startY); }
		else page.ruler.angle = Math.atan2(y - page.ruler.y, x - page.ruler.x);
	}

	// ---------- signature line ----------

	private toggleSignatureLine() {
		const page = this.doc.pages[this.visiblePageIndex];
		if (!page) return;
		page.hasSignatureLine = !page.hasSignatureLine;
		this.markDirty(); this.refreshPageTypeUI();
		this.rebuildBuffer(this.visiblePageIndex); this.paintPage(this.visiblePageIndex);
		this.refreshThumbTile(this.visiblePageIndex);
	}

	// ---------- lasso select for ink ----------

	private beginLassoInteraction(entry: PageEntry, x: number, y: number) {
		if (this.lassoSelection && this.lassoSelection.pageIndex === entry.index) {
			const b = this.lassoSelection.bounds;
			if (x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY) { this.lassoDrag = { pageIndex: entry.index, startX: x, startY: y, dx: 0, dy: 0 }; return; }
		}
		this.clearLassoSelection();
		this.draftLasso = { pageIndex: entry.index, points: [{ x, y }] };
	}

	private finishLassoPath(pageIndex: number) {
		const lasso = this.draftLasso;
		this.draftLasso = null;
		if (!lasso || lasso.points.length < 3) { this.paintPage(pageIndex); return; }
		const page = this.doc.pages[pageIndex];
		const poly = lasso.points;

		const strokeIndices: number[] = [];
		page.strokes.forEach((s, i) => { if (s.points.some((p) => pointInPolygon(p.x, p.y, poly))) strokeIndices.push(i); });
		const shapeIds = page.shapes.filter((s) => pointInPolygon(s.x1, s.y1, poly) || pointInPolygon(s.x2, s.y2, poly)).map((s) => s.id);
		const textIds = page.texts.filter((t) => pointInPolygon(t.x, t.y, poly)).map((t) => t.id);
		const imageIds = page.images.filter((i) => pointInPolygon(i.x + i.width / 2, i.y + i.height / 2, poly)).map((i) => i.id);

		if (strokeIndices.length === 0 && shapeIds.length === 0 && textIds.length === 0 && imageIds.length === 0) {
			this.lassoSelection = null; this.paintPage(pageIndex); this.refreshToolUI(); return;
		}

		const bounds = this.computeLassoBounds(page, strokeIndices, shapeIds, textIds, imageIds);
		this.lassoSelection = { pageIndex, strokeIndices, shapeIds, textIds, imageIds, bounds };
		this.paintPage(pageIndex);
		this.refreshToolUI();
	}

	private computeLassoBounds(page: InkPage, strokeIndices: number[], shapeIds: string[], textIds: string[], imageIds: string[]) {
		let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
		const expand = (x: number, y: number) => { minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y); };
		for (const i of strokeIndices) for (const p of page.strokes[i].points) expand(p.x, p.y);
		for (const id of shapeIds) { const s = page.shapes.find((x) => x.id === id); if (s) { expand(s.x1, s.y1); expand(s.x2, s.y2); } }
		for (const id of textIds) { const t = page.texts.find((x) => x.id === id); if (t) { expand(t.x, t.y); expand(t.x + t.width, t.y + t.height); } }
		for (const id of imageIds) { const im = page.images.find((x) => x.id === id); if (im) { expand(im.x, im.y); expand(im.x + im.width, im.y + im.height); } }
		if (minX === Infinity) { minX = 0; minY = 0; maxX = 0; maxY = 0; }
		const pad = 10;
		return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad };
	}

	private commitLassoDrag() {
		if (!this.lassoDrag || !this.lassoSelection) { this.lassoDrag = null; return; }
		const { pageIndex, dx, dy } = this.lassoDrag;
		const page = this.doc.pages[pageIndex];
		const sel = this.lassoSelection;

		for (const i of sel.strokeIndices) { const stroke = page.strokes[i]; if (stroke) stroke.points = stroke.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })); }
		for (const id of sel.shapeIds) { const s = page.shapes.find((x) => x.id === id); if (s) { s.x1 += dx; s.y1 += dy; s.x2 += dx; s.y2 += dy; } }
		for (const id of sel.textIds) { const t = page.texts.find((x) => x.id === id); if (t) { t.x += dx; t.y += dy; } }
		for (const id of sel.imageIds) { const im = page.images.find((x) => x.id === id); if (im) { im.x += dx; im.y += dy; } }

		sel.bounds = { minX: sel.bounds.minX + dx, minY: sel.bounds.minY + dy, maxX: sel.bounds.maxX + dx, maxY: sel.bounds.maxY + dy };
		this.lassoDrag = null;
		this.markDirty();
		this.rebuildBuffer(pageIndex);
		this.paintPage(pageIndex);
		this.refreshThumbTile(pageIndex);
	}

	private duplicateLassoSelection() {
		const sel = this.lassoSelection;
		if (!sel) return;
		const page = this.doc.pages[sel.pageIndex];
		const offset = 24;

		const newStrokeIndices: number[] = [];
		for (const i of sel.strokeIndices) {
			const orig = page.strokes[i]; if (!orig) continue;
			page.strokes.push({ ...orig, points: orig.points.map((p) => ({ ...p, x: p.x + offset, y: p.y + offset })) });
			newStrokeIndices.push(page.strokes.length - 1);
		}
		const newShapeIds: string[] = [];
		for (const id of sel.shapeIds) {
			const orig = page.shapes.find((x) => x.id === id); if (!orig) continue;
			const clone: ShapeObject = { ...orig, id: this.makeId(), x1: orig.x1 + offset, y1: orig.y1 + offset, x2: orig.x2 + offset, y2: orig.y2 + offset };
			page.shapes.push(clone); newShapeIds.push(clone.id);
		}
		const newTextIds: string[] = [];
		for (const id of sel.textIds) {
			const orig = page.texts.find((x) => x.id === id); if (!orig) continue;
			const clone: TextObject = { ...orig, id: this.makeId(), x: orig.x + offset, y: orig.y + offset };
			page.texts.push(clone); newTextIds.push(clone.id);
		}
		const newImageIds: string[] = [];
		for (const id of sel.imageIds) {
			const orig = page.images.find((x) => x.id === id); if (!orig) continue;
			const clone: ImageObject = { ...orig, id: this.makeId(), x: orig.x + offset, y: orig.y + offset };
			page.images.push(clone); newImageIds.push(clone.id);
		}

		const bounds = this.computeLassoBounds(page, newStrokeIndices, newShapeIds, newTextIds, newImageIds);
		this.lassoSelection = { pageIndex: sel.pageIndex, strokeIndices: newStrokeIndices, shapeIds: newShapeIds, textIds: newTextIds, imageIds: newImageIds, bounds };
		this.markDirty();
		this.rebuildBuffer(sel.pageIndex);
		this.paintPage(sel.pageIndex);
		this.refreshToolUI();
		this.refreshThumbTile(sel.pageIndex);
	}

	private deleteLassoSelection() {
		const sel = this.lassoSelection;
		if (!sel) return;
		const page = this.doc.pages[sel.pageIndex];
		const strokeSet = new Set(sel.strokeIndices);
		page.strokes = page.strokes.filter((_, i) => !strokeSet.has(i));
		page.shapes = page.shapes.filter((s) => !sel.shapeIds.includes(s.id));
		page.texts = page.texts.filter((t) => !sel.textIds.includes(t.id));
		page.images = page.images.filter((im) => !sel.imageIds.includes(im.id));
		this.markDirty();
		this.clearLassoSelection();
		this.rebuildBuffer(sel.pageIndex);
		this.paintPage(sel.pageIndex);
		this.refreshThumbTile(sel.pageIndex);
	}

	private clearLassoSelection() {
		if (this.lassoSelection || this.draftLasso || this.lassoDrag) {
			const idx = this.lassoSelection?.pageIndex ?? this.draftLasso?.pageIndex ?? this.lassoDrag?.pageIndex;
			this.lassoSelection = null; this.draftLasso = null; this.lassoDrag = null;
			if (idx !== undefined) this.paintPage(idx);
			this.refreshToolUI();
		}
	}

	// ---------- rendering ----------

	private scheduleLiveRender(pageIndex: number) {
		this.pendingLivePageIndex = pageIndex;
		if (this.renderScheduled) return;
		this.renderScheduled = true;
		requestAnimationFrame(() => { this.renderScheduled = false; if (this.pendingLivePageIndex !== null) this.paintPage(this.pendingLivePageIndex); });
	}

	private paintPage(pageIndex: number) {
		const entry = this.pages.find((p) => p.index === pageIndex);
		if (!entry) return;
		entry.ctx.save();
		entry.ctx.setTransform(1, 0, 0, 1, 0, 0);
		entry.ctx.clearRect(0, 0, entry.canvas.width, entry.canvas.height);
		entry.ctx.drawImage(entry.buffer, 0, 0);
		entry.ctx.restore();

		const ctx = entry.ctx;
		const page = this.doc.pages[pageIndex];

		for (const img of page.images) drawImageObject(ctx, img, this.selectedImage?.pageIndex === pageIndex && this.selectedImage.imageId === img.id, this.getOrLoadImage(img));
		for (const shape of page.shapes) drawShape(ctx, shape, this.selectedShape?.pageIndex === pageIndex && this.selectedShape.shapeId === shape.id);
		for (const t of page.texts) drawTextObject(ctx, t, this.selectedText?.pageIndex === pageIndex && this.selectedText.textId === t.id);

		if (this.draftShape && this.draftShapePageIndex === pageIndex) drawShape(ctx, this.draftShape, false);
		if (this.activeStroke && this.activePageIndex === pageIndex) drawFreehandStroke(ctx, this.activeStroke);
		if (page.ruler) drawRuler(ctx, page.ruler);
		if (this.draftLasso && this.draftLasso.pageIndex === pageIndex) drawLassoPath(ctx, this.draftLasso.points);
		if (this.lassoSelection && this.lassoSelection.pageIndex === pageIndex) {
			drawLassoBounds(ctx, this.lassoSelection.bounds, this.lassoDrag?.dx ?? 0, this.lassoDrag?.dy ?? 0);
		}
	}

	private rebuildBuffer(pageIndex: number) {
		const entry = this.pages.find((p) => p.index === pageIndex);
		if (!entry) return;
		const ctx = entry.bufferCtx;
		const { pageWidth: w, pageHeight: h } = this.doc;
		const page = this.doc.pages[pageIndex];

		ctx.clearRect(0, 0, w, h);
		ctx.fillStyle = page.backgroundColor || DEFAULT_BG;
		ctx.fillRect(0, 0, w, h);

		if (page.backdropImage) {
			const img = this.getOrLoadBackdrop(page.backdropImage, pageIndex);
			if (img.complete && img.naturalWidth > 0) {
				const scale = Math.min(w / img.naturalWidth, h / img.naturalHeight);
				const iw = img.naturalWidth * scale, ih = img.naturalHeight * scale;
				ctx.drawImage(img, (w - iw) / 2, (h - ih) / 2, iw, ih);
			}
		} else {
			drawTemplate(ctx, w, h, page.backgroundColor, this.doc.template);
		}

		if (page.type === "cover") drawCoverInfo(ctx, w, h, page.coverInfo ?? {}, page.backgroundColor);
		else if (page.type === "section" && page.sectionTitle) drawSectionHeader(ctx, w, h, page.sectionTitle, page.backgroundColor);
		else if (page.type === "contents") drawContentsHeader(ctx, w, h, page.backgroundColor);

		if (page.hasSignatureLine) drawSignatureLine(ctx, w, h, page.backgroundColor, page.firstEditDate);
		if (page.firstEditDate && (!page.type || page.type === "normal" || page.type === "section")) drawDateStamp(ctx, w, h, page.firstEditDate, page.backgroundColor);

		for (const stroke of page.strokes) drawFreehandStroke(ctx, stroke);
	}

	// ---------- contents page overlay ----------

	private rebuildPageOverlay(pageIndex: number) {
		const entry = this.pages.find((p) => p.index === pageIndex);
		if (!entry) return;
		entry.overlayEl?.remove();
		entry.overlayEl = null;
		const page = this.doc.pages[pageIndex];
		if (page.type !== "contents") return;
		const overlay = entry.pageBox.createDiv({ cls: "ink-contents-overlay" });
		entry.overlayEl = overlay;
		this.populateContentsOverlay(overlay);
	}

	private getContentsEntries(): ContentsEntry[] {
		return this.doc.pages
			.map((p, i) => ({ index: i, type: p.type, label: (p.type === "cover" ? (p.coverInfo?.title || "Cover") : p.sectionTitle) || "" }))
			.filter((e) => (e.type === "cover" || e.type === "section") && e.label.length > 0);
	}

	private populateContentsOverlay(overlay: HTMLElement) {
		overlay.empty();
		const entries = this.getContentsEntries();
		if (entries.length === 0) { overlay.createDiv({ cls: "ink-contents-empty", text: "No cover or section pages yet. Set a page's type to Cover or Section header to list it here." }); return; }
		entries.forEach((e) => {
			const row = overlay.createDiv({ cls: "ink-contents-row" });
			row.createSpan({ text: e.type === "cover" ? "\u2605" : "\u2022", cls: "ink-contents-icon" });
			row.createSpan({ text: e.label, cls: "ink-contents-title" });
			row.createSpan({ text: `Page ${e.index + 1}`, cls: "ink-contents-page" });
			row.onclick = () => this.snapToPage(e.index, true);
		});
	}

	private refreshAllContentsOverlays() {
		this.pages.forEach((entry) => { if (entry.overlayEl) this.populateContentsOverlay(entry.overlayEl); });
	}

	// ---------- page thumbnail strip ----------

	private rebuildThumbStrip() {
		this.thumbStripEl.empty();
		this.doc.pages.forEach((_, i) => {
			const tile = this.thumbStripEl.createDiv({ cls: "ink-thumb-tile" });
			tile.dataset.index = String(i);
			tile.onclick = () => this.snapToPage(i, true);
			const entry = this.pages.find((p) => p.index === i);
			if (entry) this.drawThumbTileImage(tile, entry);
		});
		this.highlightThumbTile(this.visiblePageIndex);
	}

	private drawThumbTileImage(tile: HTMLElement, entry: PageEntry) {
		tile.empty();
		const thumbW = 56;
		const scale = thumbW / this.doc.pageWidth;
		const thumbH = Math.round(this.doc.pageHeight * scale);
		const canvas = document.createElement("canvas");
		canvas.width = thumbW; canvas.height = thumbH;
		const ctx = canvas.getContext("2d");
		if (ctx) ctx.drawImage(entry.buffer, 0, 0, entry.buffer.width, entry.buffer.height, 0, 0, thumbW, thumbH);
		tile.appendChild(canvas);
	}

	private refreshThumbTile(pageIndex: number) {
		const tile = this.thumbStripEl?.querySelector(`[data-index="${pageIndex}"]`) as HTMLElement | null;
		const entry = this.pages.find((p) => p.index === pageIndex);
		if (tile && entry) this.drawThumbTileImage(tile, entry);
	}

	private highlightThumbTile(pageIndex: number) {
		this.thumbStripEl?.querySelectorAll(".ink-thumb-tile").forEach((t) => t.removeClass("is-active"));
		const tile = this.thumbStripEl?.querySelector(`[data-index="${pageIndex}"]`);
		tile?.addClass("is-active");
		tile?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
	}

	// ---------- notebook overview ----------

	private openOverview() {
		const infos: OverviewPageInfo[] = this.pages.map((entry) => {
			const thumbW = 160;
			const scale = thumbW / this.doc.pageWidth;
			const thumbH = Math.round(this.doc.pageHeight * scale);
			const thumbCanvas = document.createElement("canvas");
			thumbCanvas.width = thumbW; thumbCanvas.height = thumbH;
			const tctx = thumbCanvas.getContext("2d");
			if (tctx) {
				tctx.drawImage(entry.buffer, 0, 0, entry.buffer.width, entry.buffer.height, 0, 0, thumbW, thumbH);
				const page = this.doc.pages[entry.index];
				tctx.save(); tctx.scale(scale, scale);
				for (const img of page.images) drawImageObject(tctx, img, false, this.getOrLoadImage(img));
				for (const shape of page.shapes) drawShape(tctx, shape, false);
				for (const t of page.texts) drawTextObject(tctx, t, false);
				tctx.restore();
			}
			return { index: entry.index, thumbnailDataUrl: thumbCanvas.toDataURL() };
		});

		const modal = new NotebookOverviewModal(this.app, infos, (indicesToDelete) => this.deletePages(indicesToDelete), (index) => this.snapToPage(index, true));
		modal.open();
	}

	private deletePages(indices: number[]) {
		const toDelete = new Set(indices);
		this.doc.pages = this.doc.pages.filter((_, i) => !toDelete.has(i));
		if (this.doc.pages.length === 0) this.doc.pages = [makeBlankPage()];
		this.setSelectedShape(null); this.setSelectedText(null); this.setSelectedImage(null); this.clearLassoSelection();
		this.markDirty();
		this.visiblePageIndex = Math.min(this.visiblePageIndex, this.doc.pages.length - 1);
		this.buildLayout();
	}

	// ---------- PDF export ----------

	private async renderPageToCanvas(pageIndex: number, scale: number): Promise<HTMLCanvasElement> {
		const page = this.doc.pages[pageIndex];
		const w = this.doc.pageWidth, h = this.doc.pageHeight;
		const canvas = document.createElement("canvas");
		canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
		const ctx = canvas.getContext("2d");
		if (!ctx) return canvas;
		ctx.scale(scale, scale);

		ctx.fillStyle = page.backgroundColor || DEFAULT_BG;
		ctx.fillRect(0, 0, w, h);

		if (page.backdropImage) {
			const img = await this.ensureBackdropLoaded(page.backdropImage);
			const s = Math.min(w / img.naturalWidth, h / img.naturalHeight);
			const iw = img.naturalWidth * s, ih = img.naturalHeight * s;
			ctx.drawImage(img, (w - iw) / 2, (h - ih) / 2, iw, ih);
		} else {
			drawTemplate(ctx, w, h, page.backgroundColor, this.doc.template);
		}

		if (page.type === "cover") drawCoverInfo(ctx, w, h, page.coverInfo ?? {}, page.backgroundColor);
		else if (page.type === "section" && page.sectionTitle) drawSectionHeader(ctx, w, h, page.sectionTitle, page.backgroundColor);
		else if (page.type === "contents") { drawContentsHeader(ctx, w, h, page.backgroundColor); drawContentsListForExport(ctx, w, h, page.backgroundColor, this.getContentsEntries()); }

		if (page.hasSignatureLine) drawSignatureLine(ctx, w, h, page.backgroundColor, page.firstEditDate);
		if (page.firstEditDate && (!page.type || page.type === "normal" || page.type === "section")) drawDateStamp(ctx, w, h, page.firstEditDate, page.backgroundColor);

		for (const stroke of page.strokes) drawFreehandStroke(ctx, stroke);
		for (const img of page.images) { const el = await this.ensureImageLoaded(img); ctx.drawImage(el, img.x, img.y, img.width, img.height); }
		for (const shape of page.shapes) drawShape(ctx, shape, false);
		for (const t of page.texts) drawTextObject(ctx, t, false);

		return canvas;
	}

	private async exportToPdf(scope: "page" | "notebook") {
		new Notice(scope === "page" ? "Exporting page\u2026" : "Exporting notebook\u2026", 2000);
		try {
			const indices = scope === "page" ? [this.visiblePageIndex] : this.doc.pages.map((_, i) => i);
			const w = this.doc.pageWidth, h = this.doc.pageHeight;
			let pdf: jsPDF | null = null;

			for (const index of indices) {
				const canvas = await this.renderPageToCanvas(index, 2);
				const imgData = canvas.toDataURL("image/jpeg", 0.92);
				if (!pdf) pdf = new jsPDF({ unit: "pt", format: [w, h] });
				else pdf.addPage([w, h]);
				pdf.addImage(imgData, "JPEG", 0, 0, w, h);
			}
			if (!pdf) return;

			const arrayBuffer = pdf.output("arraybuffer") as ArrayBuffer;
			const base = this.file?.basename ?? "notebook";
			const folder = this.file?.parent?.path ?? "";
			const suffix = scope === "page" ? `-page${this.visiblePageIndex + 1}` : "";
			const outPath = (folder ? folder + "/" : "") + base + suffix + ".pdf";

			const existing = this.app.vault.getAbstractFileByPath(outPath);
			if (existing instanceof TFile) await this.app.vault.modifyBinary(existing, arrayBuffer);
			else await this.app.vault.createBinary(outPath, arrayBuffer);
			new Notice(`Exported to ${outPath}`, 4000);
		} catch (err) {
			new Notice("PDF export failed: " + err, 4000);
		}
	}
}
