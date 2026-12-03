// Vercel entry point. vercel.json sends every request that isn't a file in public/ here,
// and this file hands it to the same Express app that `npm start` runs on your computer.
// Locally, keep using `npm start` (server/server.js).
import app from "../server/app.js";

export default app;
