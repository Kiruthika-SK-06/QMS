import multer from "multer";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Ensure uploads directory exists
const uploadDir = process.env.VERCEL ? path.join("/tmp", "uploads") : path.join(__dirname, "..", "uploads");
try {
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
} catch {
  // Ignore in read-only lambda environments
}

// Storage configuration
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    // Sanitize original filename and append unique timestamp
    const safeName = file.originalname.replace(/[^a-zA-Z0-9.-]/g, "_");
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `${uniqueSuffix}-${safeName}`);
  }
});

// Allowed file types: PDF, Word, Excel, PowerPoint, Images, Text
const ALLOWED_EXTENSIONS = /\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|rtf|csv|png|jpe?g)$/i;

const fileFilter = (req, file, cb) => {
  const extname = ALLOWED_EXTENSIONS.test(path.extname(file.originalname || "").toLowerCase());

  if (extname) {
    return cb(null, true);
  }
  const err = new Error("Unsupported file format. Please upload PDF, Word, Excel, PowerPoint, text, CSV, or image files.");
  err.statusCode = 400;
  cb(err);
};

export const upload = multer({
  storage,
  limits: {
    fileSize: 25 * 1024 * 1024 // 25 MB max limit
  },
  fileFilter
});

export const UPLOAD_DIR = uploadDir;
export default upload;
