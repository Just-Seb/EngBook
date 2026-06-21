export interface InkPoint {
	x: number;
	y: number;
	pressure: number;
}

export type FreehandTool = "pen" | "highlighter" | "pencil" | "marker";

export interface InkStroke {
	tool: FreehandTool;
	points: InkPoint[];
	color: string;
	size: number;
}

export type ShapeType = "line" | "rect" | "ellipse";

export interface ShapeObject {
	id: string;
	type: ShapeType;
	x1: number;
	y1: number;
	x2: number;
	y2: number;
	color: string;
	strokeWidth: number;
	dashed: boolean;
}

export interface TextObject {
	id: string;
	x: number;
	y: number;
	text: string;
	color: string;
	fontSize: number;
	width: number;
	height: number;
}

export interface ImageObject {
	id: string;
	x: number;
	y: number;
	width: number;
	height: number;
	dataUrl: string;
}

export type PageType = "normal" | "cover" | "section" | "contents";

export interface CoverInfo {
	title?: string;
	author?: string;
	date?: string;
	volume?: string;
	project?: string;
}

export interface RulerState {
	x: number;
	y: number;
	angle: number;
}

export interface InkPage {
	strokes: InkStroke[];
	shapes: ShapeObject[];
	texts: TextObject[];
	images: ImageObject[];
	backgroundColor: string;
	type?: PageType;
	coverInfo?: CoverInfo;
	sectionTitle?: string;
	firstEditDate?: string;
	hasSignatureLine?: boolean;
	ruler?: RulerState;
	backdropImage?: string; // imported PDF slide, rendered behind everything, locked in place
}

export type TemplateType = "blank" | "lined" | "grid" | "dot" | "isometric";

export interface InkDoc {
	version: number;
	template: TemplateType;
	pageWidth: number;
	pageHeight: number;
	pages: InkPage[];
}

export type Tool = FreehandTool | "eraser" | "select" | "text" | "lasso" | ShapeType;

export const DEFAULT_BG = "#1b3a6b"; // blueprint blue

export function makeDefaultDoc(template: TemplateType = "dot", backgroundColor: string = DEFAULT_BG): InkDoc {
	return {
		version: 5,
		template,
		pageWidth: 850,
		pageHeight: 1100,
		pages: [{ strokes: [], shapes: [], texts: [], images: [], backgroundColor }],
	};
}

export function makeBlankPage(backgroundColor: string = DEFAULT_BG): InkPage {
	return { strokes: [], shapes: [], texts: [], images: [], backgroundColor };
}

export const PAGE_PADDING = 24;
export const MIN_POINT_DISTANCE = 1.2;
export const HANDLE_RADIUS = 14;
export const SHAPE_HIT_THRESHOLD = 12;
export const SQUARE_SNAP_PX = 18;
export const LINE_SNAP_RAD = (6 * Math.PI) / 180;
export const SWIPE_MOVE_THRESHOLD = 4;
export const DEFAULT_PEN_SIZE = 2;
export const DEFAULT_TEXT_FONT_SIZE = 26;
export const RULER_LENGTH = 420;
export const RULER_WIDTH = 50;
export const RULER_SNAP_DIST = RULER_WIDTH / 2 + 14;
export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
export const MAX_PINNED_COLORS = 8;

export const PRESET_COLORS = [
	"#1e1e1e", "#5c5c5c", "#ffffff",
	"#d23b3b", "#e8862e", "#e8c92e",
	"#1e8c4d", "#2255cc", "#7a3bd2",
	"#d23b8f", "#8a5a2e", "#0e8a8a",
];

export const BG_PRESET_COLORS = ["#1b3a6b", "#ffffff", "#fdf6e3", "#fff9db", "#1e1e1e", "#0b1a2b"];

export function todayString(): string {
	const m = (window as any).moment;
	return m ? m().format("MMMM D, YYYY") : new Date().toLocaleDateString();
}

export function isDarkColor(hex: string): boolean {
	if (!hex) return false;
	const c = hex.replace("#", "");
	if (c.length < 6) return false;
	const r = parseInt(c.slice(0, 2), 16), g = parseInt(c.slice(2, 4), 16), b = parseInt(c.slice(4, 6), 16);
	return (r * 299 + g * 587 + b * 114) / 1000 < 128;
}
