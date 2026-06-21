import { getStroke } from "perfect-freehand";
import { InkStroke, ShapeObject, TextObject, ImageObject, RulerState, CoverInfo, TemplateType, isDarkColor, RULER_LENGTH, RULER_WIDTH } from "./inkTypes";
import { rulerHandlePos } from "./inkGeometry";

export function drawTemplate(ctx: CanvasRenderingContext2D, w: number, h: number, bgColor: string, template: TemplateType) {
	ctx.save();
	ctx.strokeStyle = isDarkColor(bgColor) ? "rgba(255,255,255,0.18)" : "#dfe3e8";
	ctx.fillStyle = isDarkColor(bgColor) ? "rgba(255,255,255,0.25)" : "#cfd4da";
	ctx.lineWidth = 1;

	if (template === "lined") {
		const g = 32;
		for (let y = 60; y < h; y += g) { ctx.beginPath(); ctx.moveTo(40, y); ctx.lineTo(w - 40, y); ctx.stroke(); }
	} else if (template === "grid") {
		const g = 24;
		for (let x = 0; x < w; x += g) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
		for (let y = 0; y < h; y += g) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
	} else if (template === "dot") {
		const g = 24;
		for (let x = g; x < w; x += g) for (let y = g; y < h; y += g) { ctx.beginPath(); ctx.arc(x, y, 1.1, 0, Math.PI * 2); ctx.fill(); }
	} else if (template === "isometric") {
		drawIsometricTemplate(ctx, w, h);
	}
	ctx.restore();
}

function drawIsometricTemplate(ctx: CanvasRenderingContext2D, w: number, h: number) {
	const gap = 26;
	const tan30 = Math.tan(Math.PI / 6);
	for (let x = 0; x <= w; x += gap) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
	const maxOffset = Math.ceil((h * tan30) / gap) + 1;
	for (let k = -maxOffset; k <= Math.ceil(w / gap) + maxOffset; k++) {
		const x0 = k * gap;
		ctx.beginPath(); ctx.moveTo(x0, h); ctx.lineTo(x0 + h * tan30, 0); ctx.stroke();
		ctx.beginPath(); ctx.moveTo(x0, 0); ctx.lineTo(x0 + h * tan30, h); ctx.stroke();
	}
}

function fillOutline(ctx: CanvasRenderingContext2D, outline: number[][], color: string) {
	if (outline.length < 2) return;
	ctx.fillStyle = color;
	ctx.beginPath();
	ctx.moveTo(outline[0][0], outline[0][1]);
	for (let i = 1; i < outline.length; i++) ctx.lineTo(outline[i][0], outline[i][1]);
	ctx.closePath();
	ctx.fill();
}

export function drawFreehandStroke(ctx: CanvasRenderingContext2D, stroke: InkStroke) {
	const inputPoints = stroke.points.map((p) => [p.x, p.y, p.pressure]);
	ctx.save();
	switch (stroke.tool) {
		case "highlighter": {
			const outline = getStroke(inputPoints, { size: stroke.size * 6, thinning: 0, smoothing: 0.3, streamline: 0.4 });
			ctx.globalCompositeOperation = "multiply";
			ctx.globalAlpha = 0.45;
			fillOutline(ctx, outline, stroke.color);
			break;
		}
		case "pencil": {
			const outline = getStroke(inputPoints, { size: stroke.size * 3, thinning: 0.4, smoothing: 0.4, streamline: 0.5 });
			ctx.globalAlpha = 0.45;
			for (const [jx, jy] of [[0, 0], [0.6, -0.4], [-0.5, 0.5]] as [number, number][]) {
				ctx.save(); ctx.translate(jx, jy); fillOutline(ctx, outline, stroke.color); ctx.restore();
			}
			break;
		}
		case "marker": {
			const outline = getStroke(inputPoints, { size: stroke.size * 6, thinning: 0.15, smoothing: 0.5, streamline: 0.45 });
			ctx.globalAlpha = 0.92;
			fillOutline(ctx, outline, stroke.color);
			break;
		}
		default: {
			const outline = getStroke(inputPoints, { size: stroke.size * 4, thinning: 0.6, smoothing: 0.5, streamline: 0.5 });
			fillOutline(ctx, outline, stroke.color);
		}
	}
	ctx.restore();
}

export function drawShape(ctx: CanvasRenderingContext2D, shape: ShapeObject, selected: boolean) {
	ctx.save();
	ctx.strokeStyle = shape.color; ctx.lineWidth = shape.strokeWidth; ctx.lineCap = "round";
	ctx.setLineDash(shape.dashed ? [shape.strokeWidth * 3, shape.strokeWidth * 2.5] : []);
	ctx.beginPath();
	if (shape.type === "line") {
		ctx.moveTo(shape.x1, shape.y1); ctx.lineTo(shape.x2, shape.y2);
	} else if (shape.type === "rect") {
		const x = Math.min(shape.x1, shape.x2), y = Math.min(shape.y1, shape.y2);
		ctx.rect(x, y, Math.abs(shape.x2 - shape.x1), Math.abs(shape.y2 - shape.y1));
	} else if (shape.type === "ellipse") {
		const cx = (shape.x1 + shape.x2) / 2, cy = (shape.y1 + shape.y2) / 2;
		ctx.ellipse(cx, cy, Math.abs(shape.x2 - shape.x1) / 2, Math.abs(shape.y2 - shape.y1) / 2, 0, 0, Math.PI * 2);
	}
	ctx.stroke();
	ctx.restore();

	if (selected) {
		ctx.save();
		ctx.setLineDash([5, 4]); ctx.strokeStyle = "#2255cc"; ctx.lineWidth = 1;
		const minX = Math.min(shape.x1, shape.x2) - 8, minY = Math.min(shape.y1, shape.y2) - 8;
		const maxX = Math.max(shape.x1, shape.x2) + 8, maxY = Math.max(shape.y1, shape.y2) + 8;
		ctx.strokeRect(minX, minY, maxX - minX, maxY - minY);
		ctx.setLineDash([]); ctx.fillStyle = "#2255cc";
		ctx.beginPath(); ctx.arc(shape.x2, shape.y2, 6, 0, Math.PI * 2); ctx.fill();
		ctx.restore();
	}
}

export function drawTextObject(ctx: CanvasRenderingContext2D, t: TextObject, selected: boolean) {
	ctx.save();
	ctx.font = `${t.fontSize}px sans-serif`; ctx.fillStyle = t.color; ctx.textAlign = "left"; ctx.textBaseline = "top";
	t.text.split("\n").forEach((line, i) => ctx.fillText(line, t.x, t.y + i * t.fontSize * 1.3));
	ctx.restore();
	if (selected) {
		ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = "#2255cc"; ctx.lineWidth = 1;
		ctx.strokeRect(t.x - 6, t.y - 6, t.width + 12, t.height + 12);
		ctx.restore();
	}
}

export function drawImageObject(ctx: CanvasRenderingContext2D, obj: ImageObject, selected: boolean, img: HTMLImageElement) {
	if (img.complete && img.naturalWidth > 0) ctx.drawImage(img, obj.x, obj.y, obj.width, obj.height);
	if (selected) {
		ctx.save(); ctx.setLineDash([5, 4]); ctx.strokeStyle = "#2255cc"; ctx.lineWidth = 1;
		ctx.strokeRect(obj.x - 4, obj.y - 4, obj.width + 8, obj.height + 8);
		ctx.setLineDash([]); ctx.fillStyle = "#2255cc";
		ctx.beginPath(); ctx.arc(obj.x + obj.width, obj.y + obj.height, 6, 0, Math.PI * 2); ctx.fill();
		ctx.restore();
	}
}

export function drawRuler(ctx: CanvasRenderingContext2D, ruler: RulerState) {
	ctx.save();
	ctx.translate(ruler.x, ruler.y); ctx.rotate(ruler.angle);
	ctx.globalAlpha = 0.32; ctx.fillStyle = "#ffe066";
	ctx.fillRect(-RULER_LENGTH / 2, -RULER_WIDTH / 2, RULER_LENGTH, RULER_WIDTH);
	ctx.globalAlpha = 0.8; ctx.strokeStyle = "#a67c00"; ctx.lineWidth = 1.5;
	ctx.strokeRect(-RULER_LENGTH / 2, -RULER_WIDTH / 2, RULER_LENGTH, RULER_WIDTH);
	for (let i = -RULER_LENGTH / 2; i <= RULER_LENGTH / 2; i += 20) { ctx.beginPath(); ctx.moveTo(i, -RULER_WIDTH / 2); ctx.lineTo(i, -RULER_WIDTH / 2 + 8); ctx.stroke(); }
	ctx.restore();

	const handle = rulerHandlePos(ruler);
	ctx.save(); ctx.fillStyle = "#a67c00";
	ctx.beginPath(); ctx.arc(handle.x, handle.y, 9, 0, Math.PI * 2); ctx.fill();
	ctx.restore();
}

export function drawLassoPath(ctx: CanvasRenderingContext2D, points: { x: number; y: number }[]) {
	if (points.length < 2) return;
	ctx.save(); ctx.setLineDash([6, 4]); ctx.strokeStyle = "#2255cc"; ctx.lineWidth = 1.5;
	ctx.beginPath(); ctx.moveTo(points[0].x, points[0].y);
	for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
	ctx.stroke();
	ctx.restore();
}

export function drawLassoBounds(ctx: CanvasRenderingContext2D, b: { minX: number; minY: number; maxX: number; maxY: number }, dx: number, dy: number) {
	ctx.save(); ctx.setLineDash([6, 4]); ctx.strokeStyle = "#2255cc"; ctx.fillStyle = "rgba(34,85,204,0.08)"; ctx.lineWidth = 1.5;
	ctx.fillRect(b.minX + dx, b.minY + dy, b.maxX - b.minX, b.maxY - b.minY);
	ctx.strokeRect(b.minX + dx, b.minY + dy, b.maxX - b.minX, b.maxY - b.minY);
	ctx.restore();
}

function roundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
	ctx.beginPath();
	if (typeof (ctx as any).roundRect === "function") (ctx as any).roundRect(x, y, w, h, r);
	else {
		ctx.moveTo(x + r, y);
		ctx.arcTo(x + w, y, x + w, y + h, r);
		ctx.arcTo(x + w, y + h, x, y + h, r);
		ctx.arcTo(x, y + h, x, y, r);
		ctx.arcTo(x, y, x + w, y, r);
		ctx.closePath();
	}
}

export function drawCoverInfo(ctx: CanvasRenderingContext2D, w: number, h: number, info: CoverInfo, bgColor: string) {
	const light = isDarkColor(bgColor);
	const textColor = light ? "#ffffff" : "#1e1e1e";
	const frameColor = light ? "rgba(255,255,255,0.55)" : "rgba(30,30,30,0.55)";
	ctx.save();
	const frameX = 50, frameY = 50, frameW = w - 100, frameH = 230;
	ctx.strokeStyle = frameColor; ctx.lineWidth = 2;
	roundedRect(ctx, frameX, frameY, frameW, frameH, 10); ctx.stroke();
	ctx.lineWidth = 1; ctx.globalAlpha = 0.6;
	roundedRect(ctx, frameX + 8, frameY + 8, frameW - 16, frameH - 16, 6); ctx.stroke();
	ctx.globalAlpha = 1;

	ctx.fillStyle = textColor; ctx.textAlign = "center"; ctx.font = "bold 40px Georgia, serif";
	ctx.fillText(info.title || "Untitled", w / 2, frameY + 70, frameW - 60);

	ctx.strokeStyle = textColor; ctx.lineWidth = 2;
	ctx.beginPath(); ctx.moveTo(w * 0.3, frameY + 92); ctx.lineTo(w * 0.7, frameY + 92); ctx.stroke();
	ctx.lineWidth = 1;
	ctx.beginPath(); ctx.moveTo(w * 0.3, frameY + 97); ctx.lineTo(w * 0.7, frameY + 97); ctx.stroke();

	const line1 = [info.author && `Author: ${info.author}`, info.date && `Date: ${info.date}`].filter(Boolean).join("      ");
	const line2 = [info.volume && `Volume: ${info.volume}`, info.project && `Project: ${info.project}`].filter(Boolean).join("      ");
	ctx.font = "19px Georgia, serif";
	let y = frameY + 135;
	if (line1) { ctx.fillText(line1, w / 2, y, frameW - 60); y += 30; }
	if (line2) ctx.fillText(line2, w / 2, y, frameW - 60);
	ctx.restore();
}

export function drawSectionHeader(ctx: CanvasRenderingContext2D, w: number, h: number, title: string, bgColor: string) {
	const light = isDarkColor(bgColor);
	const barHeight = 50;
	ctx.save();
	ctx.fillStyle = light ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.06)";
	ctx.fillRect(0, 0, w, barHeight);
	ctx.fillStyle = light ? "#ffffff" : "#1e1e1e";
	ctx.font = "bold 22px sans-serif"; ctx.textAlign = "left"; ctx.textBaseline = "middle";
	ctx.fillText(title, 24, barHeight / 2, w - 48);
	ctx.strokeStyle = ctx.fillStyle; ctx.globalAlpha = 0.4; ctx.lineWidth = 1;
	ctx.beginPath(); ctx.moveTo(0, barHeight); ctx.lineTo(w, barHeight); ctx.stroke();
	ctx.restore();
}

export function drawContentsHeader(ctx: CanvasRenderingContext2D, w: number, h: number, bgColor: string) {
	const light = isDarkColor(bgColor);
	ctx.save(); ctx.fillStyle = light ? "#ffffff" : "#1e1e1e"; ctx.textAlign = "center"; ctx.font = "bold 32px sans-serif";
	ctx.fillText("Table of Contents", w / 2, 70);
	ctx.restore();
}

export interface ContentsEntry { index: number; type?: string; label: string; }

export function drawContentsListForExport(ctx: CanvasRenderingContext2D, w: number, h: number, bgColor: string, entries: ContentsEntry[]) {
	const light = isDarkColor(bgColor);
	ctx.save(); ctx.fillStyle = light ? "#ffffff" : "#1e1e1e"; ctx.font = "18px sans-serif"; ctx.textAlign = "left";
	let y = 140;
	if (entries.length === 0) { ctx.globalAlpha = 0.6; ctx.fillText("No cover or section pages yet.", 60, y); }
	else {
		for (const e of entries) {
			ctx.fillText(`${e.type === "cover" ? "\u2605" : "\u2022"}  ${e.label}`, 60, y);
			ctx.textAlign = "right"; ctx.fillText(`Page ${e.index + 1}`, w - 60, y); ctx.textAlign = "left";
			y += 34;
		}
	}
	ctx.restore();
}

export function drawDateStamp(ctx: CanvasRenderingContext2D, w: number, h: number, dateStr: string, bgColor: string) {
	const light = isDarkColor(bgColor);
	ctx.save(); ctx.globalAlpha = 0.55; ctx.fillStyle = light ? "#ffffff" : "#1e1e1e"; ctx.font = "12px sans-serif"; ctx.textAlign = "right";
	ctx.fillText(`Started: ${dateStr}`, w - 20, h - 14);
	ctx.restore();
}

export function drawSignatureLine(ctx: CanvasRenderingContext2D, w: number, h: number, bgColor: string, dateStr?: string) {
	const light = isDarkColor(bgColor);
	const color = light ? "#ffffff" : "#1e1e1e";
	const y = h - 64;
	ctx.save(); ctx.globalAlpha = 0.7; ctx.strokeStyle = color; ctx.lineWidth = 1;
	ctx.beginPath(); ctx.moveTo(40, y); ctx.lineTo(w * 0.62, y); ctx.stroke();
	ctx.beginPath(); ctx.moveTo(w * 0.72, y); ctx.lineTo(w - 40, y); ctx.stroke();
	ctx.font = "13px sans-serif"; ctx.textAlign = "left"; ctx.fillStyle = color;
	ctx.fillText("Signed", 40, y + 18);
	ctx.fillText(dateStr ? `Date: ${dateStr}` : "Date", w * 0.72, y + 18);
	ctx.restore();
}
