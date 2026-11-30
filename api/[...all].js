import app from "../backend/server.js";

export default function handler(req, res) {
  // If req.url doesn't start with /api, reconstruct it from query.all or path params
  if (!req.url || !req.url.startsWith("/api")) {
    const queryPath = Array.isArray(req.query?.all)
      ? req.query.all.join("/")
      : (typeof req.query?.all === "string" ? req.query.all : "");

    const urlParts = (req.url || "").split("?");
    const queryString = urlParts.length > 1 ? `?${urlParts[1]}` : "";

    req.url = `/api/${queryPath}${queryString}`;
  }

  return app(req, res);
}
