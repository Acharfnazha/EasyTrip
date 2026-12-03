import express from "express";
import * as idDocumentController from "../controllers/id-document.js";
import { isAuth } from "../middleware/is-auth.js";
import { limitDocumentScans, limitSelfies } from "../middleware/limit-attempts.js";
import { uploadDocumentImage, uploadSelfieImage } from "../middleware/upload-image.js";

const router = express.Router();

router.use(isAuth);

router.post("/scan", limitDocumentScans, uploadDocumentImage, idDocumentController.scanDocument);
router.get("/", idDocumentController.getDocument);
router.put("/", idDocumentController.saveDocument);
router.delete("/", idDocumentController.deleteDocument);

router.post("/selfie", limitSelfies, uploadSelfieImage, idDocumentController.submitSelfie);

export default router;
