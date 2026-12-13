import QRCodeStyling from "qr-code-styling";

const SIZE = 768;
const SVG_NS = "http://www.w3.org/2000/svg";

export const DEFAULT_QR_APPEARANCE = {
  topTitle: "",
  bottomTitle: "",
  color: "#000000",
  dots: "square",
  corners: "square",
  imageMode: "company",
  imageFile: null,
};

function addSvgElement(svg, name, attributes) {
  const element = svg.ownerDocument.createElementNS(SVG_NS, name);
  Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, value));
  svg.appendChild(element);
  return element;
}

function addBorder(svg, { topTitle, bottomTitle, color }) {
  addSvgElement(svg, "rect", {
    x: 8, y: 8, width: SIZE - 16, height: SIZE - 16,
    rx: 18, fill: "none", stroke: color, "stroke-width": 8,
  });

  [[topTitle, 48], [bottomTitle, SIZE - 48]].forEach(([value, y]) => {
    const title = value.trim();
    if (!title) return;
    addSvgElement(svg, "text", {
      x: SIZE / 2, y,
      fill: color,
      "font-family": "sans-serif",
      "font-weight": "bold",
      "font-size": Math.min(34, 660 / Array.from(title).length),
      "text-anchor": "middle",
      "dominant-baseline": "central",
    }).textContent = title;
  });
}

async function decodeImage(src, crossOrigin) {
  const image = new Image();
  if (crossOrigin) image.crossOrigin = "anonymous";
  image.src = src;
  await image.decode();
  return image;
}

function drawImage(image, width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable");
  context.drawImage(image, 0, 0, width, height);
  return canvas;
}

export async function embedQrLogo(source) {
  const isLocalFile = source instanceof Blob;
  const url = isLocalFile ? URL.createObjectURL(source) : source;
  try {
    const image = await decodeImage(url, !isLocalFile);
    const scale = Math.min(1, 256 / Math.max(image.naturalWidth, image.naturalHeight));
    return drawImage(
      image,
      Math.max(1, Math.round(image.naturalWidth * scale)),
      Math.max(1, Math.round(image.naturalHeight * scale)),
    ).toDataURL("image/png");
  } finally {
    if (isLocalFile) URL.revokeObjectURL(url);
  }
}

export async function renderFlyerQr(website, appearance, image) {
  const { topTitle, bottomTitle, color, dots, corners } = appearance;
  const qr = new QRCodeStyling({ type: "svg" });
  qr.applyExtension((svg) => addBorder(svg, { topTitle, bottomTitle, color }));
  qr.update({
    data: website.trim(),
    width: SIZE,
    height: SIZE,
    margin: 92,
    image,
    qrOptions: { errorCorrectionLevel: "H" },
    dotsOptions: { type: dots, color },
    cornersSquareOptions: { type: corners, color },
    cornersDotOptions: { color },
    backgroundOptions: { color: "#ffffff" },
    imageOptions: { imageSize: 0.26, margin: 8, saveAsBlob: false },
  });

  const svg = await qr.getRawData("svg");
  if (!svg) throw new Error("QR image is empty");
  // Rasterize the SVG blob directly so non-Latin titles survive the PNG export.
  const url = URL.createObjectURL(svg);
  try {
    const canvas = drawImage(await decodeImage(url), SIZE, SIZE);
    return await new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Could not encode the QR image"));
      }, "image/png");
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
