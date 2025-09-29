// server.js
// Tiny connector: sets up Express, HTTP, Socket.IO, serves static assets,
// mounts game modules on their own namespaces.

import express from "express";
import http from "http";
import { Server } from "socket.io";
import path from "path";
import { fileURLToPath } from "url";

// --- Setup
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: "*" } });

const PORT = process.env.PORT || 3000;
server.listen(PORT, "0.0.0.0", () => {
  console.log(`Server listening on http://0.0.0.0:${PORT}`);
});


// --- Static assets
app.use("/shared", express.static(path.join(__dirname, "shared")));
app.use("/games/poker", express.static(path.join(__dirname, "public/games/poker")));
app.use("/games/blackjack", express.static(path.join(__dirname, "public/games/blackjack")));
app.use("/", express.static(path.join(__dirname, "public/hub"))); // default to hub

// --- Mount game namespaces
import { registerPoker } from "./games/poker/server.js";
// (Blackjack will be mounted later once you add its module)
// import { registerBlackjack } from "./games/blackjack/server.js";

registerPoker({
  // Give Poker its own Socket.IO namespace
  io: io.of("/poker"),
  app,
});

// registerBlackjack({ io: io.of("/blackjack"), app });

// --- Start
server.listen(PORT, () => {
  console.log(`Hub running at http://localhost:${PORT}`);
  console.log(`Poker  → http://localhost:${PORT}/games/poker/`);
  console.log(`Hub    → http://localhost:${PORT}/`);
});
