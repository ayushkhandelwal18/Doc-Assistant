import multer from 'multer';
import { config } from '../config/env.js';
import { HttpError } from '../utils/http-error.js';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: config.maxPdfBytes,
    files: 1,
    fields: 1,
    parts: 2,
    fieldSize: 64 * 1024,
  },
  fileFilter(_request, file, callback) {
    if (file.mimetype !== 'application/pdf') {
      callback(new HttpError(415, 'Only PDF files are accepted.'));
      return;
    }

    callback(null, true);
  },
});

export function parsePdfUpload(request, response, next) {
  upload.single('file')(request, response, (error) => {
    if (!error) return next();
    if (error instanceof HttpError) return next(error);
    if (error.code === 'LIMIT_FILE_SIZE') {
      return next(new HttpError(413, 'PDF exceeds the configured upload size limit.'));
    }

    return next(new HttpError(400, 'Invalid PDF upload. Send one file in the "file" field.'));
  });
}

export function parseUploadMetadata(request, _response, next) {
  try {
    if (typeof request.body?.metadata !== 'string') {
      throw new HttpError(400, 'Upload metadata is required as a JSON form field.');
    }
    request.metadata = JSON.parse(request.body.metadata);
    return next();
  } catch (error) {
    return next(error instanceof HttpError
      ? error
      : new HttpError(400, 'Upload metadata must be valid JSON.'));
  }
}
