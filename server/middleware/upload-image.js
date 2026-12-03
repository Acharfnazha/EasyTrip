import crypto from "crypto";
import multer from "multer";
import {
  UPLOADS_DIR,
  deleteUploadedImage,
  UPLOADS_URL,
  readImageType,
  imageTypeFromBytes,
  photoShapeProblem,
  uploads,
} from "../utils/file.js";

const MAX_SIZE_MB = 2;
const DOCUMENT_MAX_SIZE_MB = 5;

const EXTENSIONS = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

function newImageName(file) {
  return Date.now() + "-" + crypto.randomBytes(6).toString("hex") + EXTENSIONS[file.mimetype];
}

// On disk, multer writes the photo straight into the uploads folder. With the database
// storage, the photo stays in memory until it is checked, then it is saved in the database.
const inDatabase = uploads.kind === "database";
const storage = inDatabase
  ? multer.memoryStorage()
  : multer.diskStorage({
    destination: (req, file, cb) => {
      cb(null, UPLOADS_DIR);
    },
    filename: (req, file, cb) => {
      cb(null, newImageName(file));
    },
  });

function fileFilter(req, file, cb) {
  if (EXTENSIONS[file.mimetype]) return cb(null, true);
  const error = new Error("The image must be a JPG, PNG or WebP file.");
  error.code = "WRONG_FILE_TYPE";
  cb(error);
}

const upload = multer({
  storage: storage,
  fileFilter: fileFilter,
  limits: { fileSize: MAX_SIZE_MB * 1024 * 1024, files: 1 },
});

function imageError(res, message) {
  res.status(400).json({ error: "Please correct the highlighted fields.", fields: { image: message } });
}

export function uploadImage(req, res, next) {
  upload.single("image")(req, res, async (error) => {
    if (error) {
      if (error.code === "WRONG_FILE_TYPE") return imageError(res, error.message);
      if (error.code === "LIMIT_FILE_SIZE") return imageError(res, `The image must be ${MAX_SIZE_MB} MB or smaller.`);
      if (error instanceof multer.MulterError) return imageError(res, "Send one image, in the image field.");
      return next(error);
    }
    if (!req.file) return next();

    if (inDatabase) {
      try {
        if (imageTypeFromBytes(req.file.buffer) !== req.file.mimetype) {
          return imageError(res, "This file is not a real JPG, PNG or WebP image.");
        }
        req.file.filename = newImageName(req.file);
        await uploads.write(req.file.filename, req.file.buffer);
        req.file.buffer = null;
      } catch (saveError) {
        return next(saveError);
      }
      return next();
    }

    try {
      const realType = await readImageType(req.file.path);
      if (realType !== req.file.mimetype) {
        deleteUploadedImage(UPLOADS_URL + req.file.filename);
        return imageError(res, "This file is not a real JPG, PNG or WebP image.");
      }
    } catch (readError) {
      deleteUploadedImage(UPLOADS_URL + req.file.filename);
      return next(readError);
    }
    next();
  });
}

const documentUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: fileFilter,
  limits: { fileSize: DOCUMENT_MAX_SIZE_MB * 1024 * 1024, files: 2, fields: 2, fieldSize: 100 },
});

function documentError(res, message) {
  res.status(400).json({ error: message, fields: { document: message } });
}

export function uploadDocumentImage(req, res, next) {
  documentUpload.fields([{ name: "document", maxCount: 1 }, { name: "back", maxCount: 1 }])(req, res, async (error) => {
    if (error) {
      if (error.code === "WRONG_FILE_TYPE") return documentError(res, "The photo must be a JPG, PNG or WebP image.");
      if (error.code === "LIMIT_FILE_SIZE") {
        return documentError(res, `Each photo must be ${DOCUMENT_MAX_SIZE_MB} MB or smaller.`);
      }
      if (error instanceof multer.MulterError) {
        return documentError(res, "Send the document type, the front photo in the document field, and optionally the back.");
      }
      return next(error);
    }
    const files = req.files || {};
    req.file = files.document ? files.document[0] : null;
    req.backFile = files.back ? files.back[0] : null;
    req.files = null;
    if (!req.file) return documentError(res, "Choose a photo of your document.");

    for (const file of [req.file, req.backFile].filter(Boolean)) {
      if (imageTypeFromBytes(file.buffer) !== file.mimetype) {
        req.file = null;
        req.backFile = null;
        return documentError(res, "This file is not a real JPG, PNG or WebP image.");
      }
      const problem = await photoShapeProblem(file.buffer);
      if (problem) {
        req.file = null;
        req.backFile = null;
        return documentError(res, problem);
      }
    }
    next();
  });
}

const SELFIE_FIELDS = ["selfie", "straight", "left", "right", "closer"];
const selfieUpload = multer({
  storage: multer.memoryStorage(),
  fileFilter: fileFilter,
  limits: { fileSize: DOCUMENT_MAX_SIZE_MB * 1024 * 1024, files: SELFIE_FIELDS.length, fields: 1, fieldSize: 20 },
});

function selfieError(res, message) {
  res.status(400).json({ error: message, fields: { selfie: message } });
}

export function uploadSelfieImage(req, res, next) {
  selfieUpload.fields(SELFIE_FIELDS.map((name) => ({ name: name, maxCount: 1 })))(req, res, async (error) => {
    if (error) {
      if (error.code === "WRONG_FILE_TYPE") return selfieError(res, "The photos must be JPG, PNG or WebP images.");
      if (error.code === "LIMIT_FILE_SIZE") return selfieError(res, `Each photo must be ${DOCUMENT_MAX_SIZE_MB} MB or smaller.`);
      if (error instanceof multer.MulterError) return selfieError(res, "Send the selfie in the selfie field, and at most one photo per movement.");
      return next(error);
    }
    const files = req.files || {};
    if (!files.selfie) return selfieError(res, "Choose your selfie.");

    req.photos = {};
    for (const name of SELFIE_FIELDS) {
      const file = files[name] && files[name][0];
      if (!file) continue;
      if (imageTypeFromBytes(file.buffer) !== file.mimetype) {
        req.files = null;
        return selfieError(res, "This file is not a real JPG, PNG or WebP image.");
      }
      const problem = await photoShapeProblem(file.buffer);
      if (problem) {
        req.files = null;
        return selfieError(res, problem);
      }
      req.photos[name] = { buffer: file.buffer, mimetype: file.mimetype };
    }
    req.files = null;
    next();
  });
}
