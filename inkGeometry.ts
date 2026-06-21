import { ShapeObject, TextObject, ImageObject, RulerState, SHAPE_HIT_THRESHOLD, SQUARE_SNAP_PX, LINE_SNAP_RAD, RULER_LENGTH, RULER_WIDTH } from "./inkTypes";

export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
	const dx = bx - ax, dy = by - ay;
	const lenSq = dx * dx + dy * dy;
	let t = lenSq === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lenSq;
	t = Math.max(0, Math.min(1, t));
	return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function pointInPolygon(x: number, y: number, poly: { x: number; y: number }[]): boolean {
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
		if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
	}
	return inside;
}

export function hitTestShapes(shapes: ShapeObject[], x: number, y: number): ShapeObject | undefined {
	for (let i = shapes.length - 1; i >= 0; i--) {
		const s = shapes[i];
		if (s.type === "line") {
			if (distToSegment(x, y, s.x1, s.y1, s.x2, s.y2) < SHAPE_HIT_THRESHOLD) return s;
		} else if (s.type === "rect") {
			const minX = Math.min(s.x1, s.x2), maxX = Math.max(s.x1, s.x2), minY = Math.min(s.y1, s.y2), maxY = Math.max(s.y1, s.y2);
			const edges: [number, number, number, number][] = [
				[minX, minY, maxX, minY], [maxX, minY, maxX, maxY], [maxX, maxY, minX, maxY], [minX, maxY, minX, minY],
			];
			if (edges.some(([ax, ay, bx, by]) => distToSegment(x, y, ax, ay, bx, by) < SHAPE_HIT_THRESHOLD)) return s;
		} else if (s.type === "ellipse") {
			const cx = (s.x1 + s.x2) / 2, cy = (s.y1 + s.y2) / 2;
			const rx = Math.abs(s.x2 - s.x1) / 2 || 1, ry = Math.abs(s.y2 - s.y1) / 2 || 1;
			const norm = Math.hypot((x - cx) / rx, (y - cy) / ry);
			if (Math.abs(norm - 1) < SHAPE_HIT_THRESHOLD / Math.max(rx, ry)) return s;
		}
	}
	return undefined;
}

export function hitTestTexts(texts: TextObject[], x: number, y: number): TextObject | undefined {
	for (let i = texts.length - 1; i >= 0; i--) {
		const t = texts[i];
		if (x >= t.x - 4 && x <= t.x + t.width + 4 && y >= t.y - 4 && y <= t.y + t.height + 4) return t;
	}
	return undefined;
}

export function hitTestImages(images: ImageObject[], x: number, y: number): ImageObject | undefined {
	for (let i = images.length - 1; i >= 0; i--) {
		const img = images[i];
		if (x >= img.x && x <= img.x + img.width && y >= img.y && y <= img.y + img.height) return img;
	}
	return undefined;
}

/** Mutates shape.x2/y2 to snap a rect/ellipse to equal width/height - magnetically when close,
 *  or always when force is true. A 1:1 lock IS a 45deg corner lock for a rectangle. */
export function maybeConstrainSquare(shape: ShapeObject, force: boolean) {
	const w = shape.x2 - shape.x1, h = shape.y2 - shape.y1;
	const aw = Math.abs(w), ah = Math.abs(h);
	if (!force && Math.abs(aw - ah) >= SQUARE_SNAP_PX) return;
	const size = Math.max(aw, ah);
	shape.x2 = shape.x1 + size * (w < 0 ? -1 : 1);
	shape.y2 = shape.y1 + size * (h < 0 ? -1 : 1);
}

/** Mutates shape.x2/y2 to snap a line to the nearest 45deg increment - magnetically when
 *  close, or always when force is true. */
export function maybeConstrainLineAngle(shape: ShapeObject, force: boolean) {
	const dx = shape.x2 - shape.x1, dy = shape.y2 - shape.y1;
	if (dx === 0 && dy === 0) return;
	const len = Math.hypot(dx, dy);
	const angle = Math.atan2(dy, dx);
	const snapAngles = [0, Math.PI / 4, Math.PI / 2, (3 * Math.PI) / 4, Math.PI, (-3 * Math.PI) / 4, -Math.PI / 2, -Math.PI / 4];
	let nearest = snapAngles[0], bestDiff = Infinity;
	for (const s of snapAngles) {
		const diff = Math.abs(Math.atan2(Math.sin(angle - s), Math.cos(angle - s)));
		if (diff < bestDiff) { bestDiff = diff; nearest = s; }
	}
	if (!force && bestDiff >= LINE_SNAP_RAD) return;
	shape.x2 = shape.x1 + Math.cos(nearest) * len;
	shape.y2 = shape.y1 + Math.sin(nearest) * len;
}

export function rulerHandlePos(ruler: RulerState): { x: number; y: number } {
	return { x: ruler.x + Math.cos(ruler.angle) * (RULER_LENGTH / 2), y: ruler.y + Math.sin(ruler.angle) * (RULER_LENGTH / 2) };
}

export function isPointOnRuler(x: number, y: number, ruler: RulerState): boolean {
	const dir = { x: Math.cos(ruler.angle), y: Math.sin(ruler.angle) };
	const rel = { x: x - ruler.x, y: y - ruler.y };
	const along = rel.x * dir.x + rel.y * dir.y;
	const across = Math.abs(rel.x * -dir.y + rel.y * dir.x);
	return Math.abs(along) <= RULER_LENGTH / 2 && across <= RULER_WIDTH / 2;
}

export function distanceToRulerLine(x: number, y: number, ruler: RulerState): number {
	const dir = { x: Math.cos(ruler.angle), y: Math.sin(ruler.angle) };
	const rel = { x: x - ruler.x, y: y - ruler.y };
	const along = rel.x * dir.x + rel.y * dir.y;
	if (Math.abs(along) > RULER_LENGTH / 2 + 20) return Infinity;
	return Math.abs(rel.x * -dir.y + rel.y * dir.x);
}

export function projectOntoRuler(x: number, y: number, ruler: RulerState): { x: number; y: number } {
	const dir = { x: Math.cos(ruler.angle), y: Math.sin(ruler.angle) };
	const rel = { x: x - ruler.x, y: y - ruler.y };
	const t = rel.x * dir.x + rel.y * dir.y;
	return { x: ruler.x + dir.x * t, y: ruler.y + dir.y * t };
}

export function measureMultilineText(text: string, fontSize: number): { width: number; height: number } {
	const measureCanvas = document.createElement("canvas");
	const ctx = measureCanvas.getContext("2d");
	const lines = text.split("\n");
	let width = 10;
	if (ctx) {
		ctx.font = `${fontSize}px sans-serif`;
		for (const line of lines) width = Math.max(width, ctx.measureText(line).width);
	}
	return { width, height: lines.length * fontSize * 1.3 };
}
