// backend/bills/runOcr.js
const Tesseract = require("tesseract.js");

// Returns a flat word list with bounding boxes, or throws — callers must
// catch this and fall back to "not verified" rather than crash the pipeline.
const extractWords = async (imageBuffer) => {
  // The top-level recognize() convenience fn doesn't expose block/word
  // bounding boxes — only the lower-level Worker API's `output` param does.
  const worker = await Tesseract.createWorker("eng");
  let data;
  try {
    ({ data } = await worker.recognize(imageBuffer, {}, { blocks: true }));
  } finally {
    await worker.terminate();
  }
  const words = [];
  for (const block of data.blocks || []) {
    for (const para of block.paragraphs || []) {
      for (const line of para.lines || []) {
        for (const word of line.words || []) {
          words.push({ text: word.text, bbox: word.bbox });
        }
      }
    }
  }
  return words;
};

module.exports = { extractWords };
