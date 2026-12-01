export default function handler(req, res) {
  res.setHeader("Content-Type", "application/json");
  return res.status(404).json({
    success: false,
    message: "Endpoint disabled"
  });
}
