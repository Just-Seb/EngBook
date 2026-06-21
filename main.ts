import { Plugin, TFile, WorkspaceLeaf, Notice, normalizePath } from "obsidian";
import * as pdfjsLib from "pdfjs-dist";
import { INK_VIEW_TYPE, InkView } from "./inkView";
import { DEFAULT_SETTINGS, HandwrittenNotesSettings, HandwrittenNotesSettingTab } from "./settings";

export default class HandwrittenNotesPlugin extends Plugin {
	settings: HandwrittenNotesSettings;
	pdfjsLib = pdfjsLib;

	async onload() {
		await this.loadSettings();
		this.addSettingTab(new HandwrittenNotesSettingTab(this.app, this));

		// pdf.js needs its worker script as a separate file (it runs off the main thread).
		// We ship it alongside main.js and point pdf.js at it via the vault's resource path,
		// which works the same way on desktop and mobile.
		try {
			const workerPath = normalizePath(`${this.app.vault.configDir}/plugins/${this.manifest.id}/pdf.worker.min.mjs`);
			pdfjsLib.GlobalWorkerOptions.workerSrc = this.app.vault.adapter.getResourcePath(workerPath);
		} catch (e) {
			console.error("Handwritten Notes: could not set up the PDF worker", e);
		}

		this.registerView(INK_VIEW_TYPE, (leaf: WorkspaceLeaf) => new InkView(leaf, this));
		this.registerExtensions(["ink"], INK_VIEW_TYPE);

		this.addRibbonIcon("pen-tool", "New handwritten note", async () => {
			await this.createNewInkNote();
		});

		this.addCommand({
			id: "create-handwritten-note",
			name: "Create new handwritten note",
			callback: async () => {
				await this.createNewInkNote();
			},
		});
	}

	async loadSettings() {
		this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	/** Re-renders every currently open Handwritten Notes view, used after a settings change
	 *  (like switching toolbar mode) so it takes effect immediately without reopening notes. */
	refreshOpenViews() {
		for (const leaf of this.app.workspace.getLeavesOfType(INK_VIEW_TYPE)) {
			const view = leaf.view as InkView;
			view.onSettingsChanged?.();
		}
	}

	async createNewInkNote() {
		const folder = this.app.fileManager.getNewFileParent("");
		const fileName = `Handwritten ${window.moment().format("YYYY-MM-DD HHmmss")}.ink`;
		const path = folder.path ? `${folder.path}/${fileName}` : fileName;

		const emptyDoc = {
			version: 4,
			template: this.settings.defaultTemplate,
			pageWidth: 850,
			pageHeight: 1100,
			pages: [{ strokes: [], shapes: [], texts: [], images: [], backgroundColor: this.settings.defaultBackgroundColor }],
		};

		try {
			const file: TFile = await this.app.vault.create(path, JSON.stringify(emptyDoc));
			const leaf = this.app.workspace.getLeaf(true);
			await leaf.openFile(file);
		} catch (e) {
			new Notice("Could not create handwritten note: " + e);
		}
	}

	onunload() {}
}
