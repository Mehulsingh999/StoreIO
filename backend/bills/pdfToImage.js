// backend/bills/pdfToImage.js
// Renders page 1 of a PDF to a PNG buffer, so the rest of the pipeline
// (vision read + OCR row check) only ever has to deal with images.
// pdfjs-dist ships ESM-only now, so it's loaded via dynamic import from this
// CommonJS module. @napi-rs/canvas ships prebuilt native bindings per
// platform — no system Ghostscript/poppler install required.
const { createCanvas } = require("@napi-rs/canvas");

class NodeCanvasFactory {
  create(width, height) {
    const canvas = createCanvas(width, height);
    return { canvas, context: canvas.getContext("2d") };
  }
  reset(canvasAndContext, width, height) {
    canvasAndContext.canvas.width = width;
    canvasAndContext.canvas.height = height;
  }
  destroy(canvasAndContext) {
    canvasAndContext.canvas.width = 0;
    canvasAndContext.canvas.height = 0;
    canvasAndContext.canvas = null;
    canvasAndContext.context = null;
  }
}

const pdfFirstPageToPng = async (pdfBuffer) => {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(pdfBuffer),
    useSystemFonts: true,
    disableFontFace: true,
  });
  const doc = await loadingTask.promise;

  const page = await doc.getPage(1);
  const viewport = page.getViewport({ scale: 2 }); // 2x for sharper OCR
  const canvasFactory = new NodeCanvasFactory();
  const canvasAndContext = canvasFactory.create(viewport.width, viewport.height);

  await page.render({
    canvasContext: canvasAndContext.context,
    viewport,
    canvasFactory,
  }).promise;

  const png = canvasAndContext.canvas.toBuffer("image/png");
  await loadingTask.destroy();
  return png;
};

module.exports = { pdfFirstPageToPng };
