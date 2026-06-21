import { App, PluginSettingTab, Setting } from "obsidian";
import type HandwrittenNotesPlugin from "./main";

export type ToolbarMode = "big" | "reduced";
export type TemplateType = "blank" | "lined" | "grid" | "dot" | "isometric";

export interface HandwrittenNotesSettings {
	toolbarMode: ToolbarMode;
	autoHideBig: boolean;
	autoHideReduced: boolean;
	defaultTemplate: TemplateType;
	defaultBackgroundColor: string;
	defaultPenColor: string;
	pdfImportQuality: number; // render scale factor used when rasterizing imported PDF pages
	pinnedColors: string[];
	showThumbnailStrip: boolean;
}

export const DEFAULT_SETTINGS: HandwrittenNotesSettings = {
	toolbarMode: "big",
	autoHideBig: false,
	autoHideReduced: true,
	defaultTemplate: "dot",
	defaultBackgroundColor: "#1b3a6b",
	defaultPenColor: "#ffffff",
	pdfImportQuality: 2,
	pinnedColors: [],
	showThumbnailStrip: true,
};

export class HandwrittenNotesSettingTab extends PluginSettingTab {
	plugin: HandwrittenNotesPlugin;

	constructor(app: App, plugin: HandwrittenNotesPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		containerEl.createEl("h2", { text: "Handwritten Notes" });

		new Setting(containerEl)
			.setName("Toolbar mode")
			.setDesc("Big shows every tool at once. Reduced shows only the essentials, with a More button for everything else. You can also switch this from the toolbar itself at any time.")
			.addDropdown((d) =>
				d
					.addOption("big", "Big (everything visible)")
					.addOption("reduced", "Reduced (essentials + More)")
					.setValue(this.plugin.settings.toolbarMode)
					.onChange(async (v) => {
						this.plugin.settings.toolbarMode = v as ToolbarMode;
						await this.plugin.saveSettings();
						this.plugin.refreshOpenViews();
					})
			);

		new Setting(containerEl)
			.setName("Auto-hide toolbar in Big mode")
			.setDesc("Hide the toolbar while you're actively drawing, and bring it back when you lift the pen.")
			.addToggle((t) =>
				t.setValue(this.plugin.settings.autoHideBig).onChange(async (v) => {
					this.plugin.settings.autoHideBig = v;
					await this.plugin.saveSettings();
				})
			);

		new Setting(containerEl)
			.setName("Auto-hide toolbar in Reduced mode")
			.addToggle((t) =>
				t.setValue(this.plugin.settings.autoHideReduced).onChange(async (v) => {
					this.plugin.settings.autoHideReduced = v;
					await this.plugin.saveSettings();
				})
			);

		new Setting(containerEl)
			.setName("Show page thumbnail strip")
			.setDesc("A row of small page previews for quick navigation, shown above the page.")
			.addToggle((t) =>
				t.setValue(this.plugin.settings.showThumbnailStrip).onChange(async (v) => {
					this.plugin.settings.showThumbnailStrip = v;
					await this.plugin.saveSettings();
					this.plugin.refreshOpenViews();
				})
			);

		containerEl.createEl("h3", { text: "Defaults for new notebooks" });

		new Setting(containerEl)
			.setName("Default template")
			.addDropdown((d) => {
				(["blank", "lined", "grid", "dot", "isometric"] as const).forEach((t) => d.addOption(t, t));
				d.setValue(this.plugin.settings.defaultTemplate).onChange(async (v) => {
					this.plugin.settings.defaultTemplate = v as TemplateType;
					await this.plugin.saveSettings();
				});
			});

		new Setting(containerEl)
			.setName("Default page background")
			.addColorPicker((c) =>
				c.setValue(this.plugin.settings.defaultBackgroundColor).onChange(async (v) => {
					this.plugin.settings.defaultBackgroundColor = v;
					await this.plugin.saveSettings();
				})
			);

		new Setting(containerEl)
			.setName("Default pen colour")
			.addColorPicker((c) =>
				c.setValue(this.plugin.settings.defaultPenColor).onChange(async (v) => {
					this.plugin.settings.defaultPenColor = v;
					await this.plugin.saveSettings();
				})
			);

		containerEl.createEl("h3", { text: "PDF import" });

		new Setting(containerEl)
			.setName("Import quality")
			.setDesc("Higher quality looks sharper when you zoom in on an imported lecture slide, but increases the notebook's file size per imported page.")
			.addSlider((s) =>
				s
					.setLimits(1, 3, 0.5)
					.setValue(this.plugin.settings.pdfImportQuality)
					.setDynamicTooltip()
					.onChange(async (v) => {
						this.plugin.settings.pdfImportQuality = v;
						await this.plugin.saveSettings();
					})
			);
	}
}
