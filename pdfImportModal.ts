import { App, Modal } from "obsidian";
import type { PDFDocumentProxy } from "pdfjs-dist";

export class PdfImportModal extends Modal {
	pdfDoc: PDFDocumentProxy;
	onConfirm: (selectedPageNumbers: number[]) => void;
	selected: Set<number> = new Set();
	importBtn: HTMLButtonElement;

	constructor(app: App, pdfDoc: PDFDocumentProxy, onConfirm: (selectedPageNumbers: number[]) => void) {
		super(app);
		this.pdfDoc = pdfDoc;
		this.onConfirm = onConfirm;
	}

	async onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("ink-pdf-import-modal");

		contentEl.createEl("h2", { text: "Import PDF" });
		contentEl.createEl("p", {
			text: `${this.pdfDoc.numPages} page${this.pdfDoc.numPages === 1 ? "" : "s"}. Deselect any you don't want, then import. Each page becomes its own notebook page with the slide as a background you can write on.`,
			cls: "ink-overview-hint",
		});

		const toolbarRow = contentEl.createDiv({ cls: "ink-popover-row" });
		const selectAllBtn = toolbarRow.createEl("button", { text: "Select all", cls: "ink-btn" });
		const selectNoneBtn = toolbarRow.createEl("button", { text: "Select none", cls: "ink-btn" });

		const grid = contentEl.createDiv({ cls: "ink-overview-grid" });
		const cards: HTMLElement[] = [];

		for (let i = 1; i <= this.pdfDoc.numPages; i++) {
			this.selected.add(i);
			const card = grid.createDiv({ cls: "ink-overview-card is-selected" });
			card.dataset.page = String(i);
			cards.push(card);

			const thumbHolder = card.createDiv({ cls: "ink-pdf-thumb-holder" });
			thumbHolder.createDiv({ cls: "ink-pdf-thumb-loading", text: "\u2026" });

			const check = card.createDiv({ cls: "ink-overview-check" });
			check.setText("\u2713");

			card.createDiv({ cls: "ink-overview-label", text: `Page ${i}` });

			card.onclick = () => {
				if (this.selected.has(i)) {
					this.selected.delete(i);
					card.removeClass("is-selected");
				} else {
					this.selected.add(i);
					card.addClass("is-selected");
				}
				this.updateImportButton();
			};
		}

		selectAllBtn.onclick = () => {
			cards.forEach((c, idx) => { this.selected.add(idx + 1); c.addClass("is-selected"); });
			this.updateImportButton();
		};
		selectNoneBtn.onclick = () => {
			cards.forEach((c) => c.removeClass("is-selected"));
			this.selected.clear();
			this.updateImportButton();
		};

		const footer = contentEl.createDiv({ cls: "ink-overview-footer" });
		this.importBtn = footer.createEl("button", { text: `Import ${this.pdfDoc.numPages} pages`, cls: "ink-overview-delete-btn" });
		this.importBtn.style.background = "var(--interactive-accent)";
		this.importBtn.onclick = () => {
			this.onConfirm(Array.from(this.selected).sort((a, b) => a - b));
			this.close();
		};
		const cancelBtn = footer.createEl("button", { text: "Cancel", cls: "ink-overview-close-btn" });
		cancelBtn.onclick = () => this.close();

		// Render thumbnails progressively so the modal opens instantly even for long decks.
		for (let i = 1; i <= this.pdfDoc.numPages; i++) {
			try {
				const page = await this.pdfDoc.getPage(i);
				const viewport = page.getViewport({ scale: 0.3 });
				const canvas = document.createElement("canvas");
				canvas.width = viewport.width;
				canvas.height = viewport.height;
				const ctx = canvas.getContext("2d");
				if (ctx) {
					await page.render({ canvasContext: ctx, viewport, canvas } as any).promise;
				}
				const holder = cards[i - 1].querySelector(".ink-pdf-thumb-holder");
				if (holder) {
					holder.empty();
					holder.appendChild(canvas);
				}
			} catch (e) {
				// If a single page fails to render, leave its placeholder rather than blocking the rest.
			}
		}
	}

	private updateImportButton() {
		const n = this.selected.size;
		this.importBtn.setText(n === 0 ? "Select at least one page" : `Import ${n} page${n > 1 ? "s" : ""}`);
		this.importBtn.disabled = n === 0;
	}

	onClose() {
		this.contentEl.empty();
	}
}
