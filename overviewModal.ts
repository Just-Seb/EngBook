import { App, Modal } from "obsidian";

export interface OverviewPageInfo {
	index: number;
	thumbnailDataUrl: string;
}

export class NotebookOverviewModal extends Modal {
	pages: OverviewPageInfo[];
	onDelete: (indicesToDelete: number[]) => void;
	onJump: (index: number) => void;
	selected: Set<number> = new Set();

	constructor(app: App, pages: OverviewPageInfo[], onDelete: (indices: number[]) => void, onJump: (index: number) => void) {
		super(app);
		this.pages = pages;
		this.onDelete = onDelete;
		this.onJump = onJump;
	}

	onOpen() {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.addClass("ink-overview-modal");

		contentEl.createEl("h2", { text: "Notebook overview" });
		contentEl.createEl("p", {
			text: "Tap a page to jump to it. Tap the circle to select pages for deletion.",
			cls: "ink-overview-hint",
		});

		const grid = contentEl.createDiv({ cls: "ink-overview-grid" });

		this.pages.forEach((p) => {
			const card = grid.createDiv({ cls: "ink-overview-card" });
			card.dataset.index = String(p.index);

			const img = card.createEl("img", { cls: "ink-overview-thumb" });
			img.src = p.thumbnailDataUrl;

			const check = card.createDiv({ cls: "ink-overview-check" });
			check.setText("\u2713");
			check.onclick = (ev) => {
				ev.stopPropagation();
				if (this.selected.has(p.index)) {
					this.selected.delete(p.index);
					card.removeClass("is-selected");
				} else {
					this.selected.add(p.index);
					card.addClass("is-selected");
				}
				this.updateDeleteButton();
			};

			card.createDiv({ cls: "ink-overview-label", text: `Page ${p.index + 1}` });

			card.onclick = () => {
				this.onJump(p.index);
				this.close();
			};
		});

		const footer = contentEl.createDiv({ cls: "ink-overview-footer" });
		this.deleteBtn = footer.createEl("button", {
			text: "Delete selected",
			cls: "ink-overview-delete-btn",
		});
		this.deleteBtn.disabled = true;
		this.deleteBtn.onclick = () => {
			if (this.selected.size === 0) return;
			if (this.selected.size === this.pages.length) {
				// Keep at least one page in the notebook at all times.
				this.deleteBtn.setText("Can't delete every page");
				window.setTimeout(() => this.updateDeleteButton(), 1500);
				return;
			}
			this.onDelete(Array.from(this.selected));
			this.close();
		};

		const closeBtn = footer.createEl("button", { text: "Close", cls: "ink-overview-close-btn" });
		closeBtn.onclick = () => this.close();
	}

	deleteBtn: HTMLButtonElement;

	private updateDeleteButton() {
		const n = this.selected.size;
		this.deleteBtn.disabled = n === 0;
		this.deleteBtn.setText(n === 0 ? "Delete selected" : `Delete ${n} page${n > 1 ? "s" : ""}`);
	}

	onClose() {
		this.contentEl.empty();
	}
}
