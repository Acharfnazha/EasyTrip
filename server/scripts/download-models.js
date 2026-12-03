import crypto from "crypto";
import fs from "fs";
import path from "path";
import rootDir from "../utils/path.js";

const DIR = path.join(rootDir, "ml-models");
const RAPID = "https://www.modelscope.cn/models/RapidAI/RapidOCR/resolve/v3.10.0";
const ZOO = "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models";

const MODELS = [
  ["ppocrv5_det_mobile.onnx", `${RAPID}/onnx/PP-OCRv5/det/ch_PP-OCRv5_det_mobile.onnx`, "4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae"],
  ["ppocrv5_arabic_rec_mobile.onnx", `${RAPID}/onnx/PP-OCRv5/rec/arabic_PP-OCRv5_rec_mobile.onnx`, "c1192e632d0baa9146ae5b756a0e635e3dc63c1733737ebfd1629e87144e9295"],
  ["ppocrv5_en_rec_mobile.onnx", `${RAPID}/onnx/PP-OCRv5/rec/en_PP-OCRv5_rec_mobile.onnx`, "c3461add59bb4323ecba96a492ab75e06dda42467c9e3d0c18db5d1d21924be8"],
  ["ppocrv5_arabic_dict.txt", `${RAPID}/paddle/PP-OCRv5/rec/arabic_PP-OCRv5_rec_mobile/ppocrv5_arabic_dict.txt`, "7f92f7dbb9b75a4787a83bfb4f6d14a8ab515525130c9d40a9036f61cf6999e9"],
  ["ppocrv5_en_dict.txt", `${RAPID}/paddle/PP-OCRv5/rec/en_PP-OCRv5_rec_mobile/ppocrv5_en_dict.txt`, "e025a66d31f327ba0c232e03f407ae8d105e1e709e7ccb3f408aa778c24e70d6"],
  ["face_detection_yunet_2023mar.onnx", `${ZOO}/face_detection_yunet/face_detection_yunet_2023mar.onnx`, "8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4"],
  ["face_recognition_sface_2021dec.onnx", `${ZOO}/face_recognition_sface/face_recognition_sface_2021dec.onnx`, "0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79"],
];

const sha256 = (buffer) => crypto.createHash("sha256").update(buffer).digest("hex");

fs.mkdirSync(DIR, { recursive: true });
let failed = 0;
for (const [name, url, expected] of MODELS) {
  const file = path.join(DIR, name);
  if (fs.existsSync(file) && sha256(fs.readFileSync(file)) === expected) {
    console.log(`ok        ${name}`);
    continue;
  }
  process.stdout.write(`download  ${name} ... `);
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok) {
    console.log(`failed (HTTP ${response.status})`);
    failed++;
    continue;
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  if (sha256(buffer) !== expected) {
    console.log("REFUSED: the checksum does not match (the file was not saved)");
    failed++;
    continue;
  }
  fs.writeFileSync(file, buffer);
  console.log(`done (${Math.round(buffer.length / 1024)} KB)`);
}
if (failed) {
  console.error(`${failed} model(s) missing: the server falls back to Tesseract.js and skips the face check.`);
  process.exit(1);
}
console.log("All models are installed and verified.");
