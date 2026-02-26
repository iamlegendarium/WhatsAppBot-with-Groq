const {
    makeWASocket,
    useMultiFileAuthState,
    fetchLatestBaileysVersion,
  } = require("@whiskeysockets/baileys");
  const qrcode = require("qrcode-terminal");
  const fetch = require("node-fetch");
  require("dotenv").config();
  
  // Keep conversation history per contact
  const conversationHistory = new Map();
  const HISTORY_LIMIT = 5;
  
  // List of contacts to exclude
  const EXCLUDED_CONTACTS = ["234@s.whatsapp.net"];
  
  async function startWhatsApp() {
    const { state, saveCreds } = await useMultiFileAuthState("dev_auth_info");
  
    const { version } = await fetchLatestBaileysVersion();
    console.log("Using WA version:", version);
  
    const sock = makeWASocket({
      version,
      auth: state,
      browser: ["Ubuntu", "Chrome", "20.0.0"],
    });
  
    sock.ev.on("creds.update", saveCreds);
  
    sock.ev.on("connection.update", ({ connection, qr, lastDisconnect }) => {
      if (qr) {
        console.log("Scan this QR code with WhatsApp:");
        qrcode.generate(qr, { small: true });
      }
      if (connection === "open") console.log("WhatsApp connected!");
      if (connection === "close") {
        const shouldReconnect =
          lastDisconnect?.error?.output?.statusCode !== 401;
        console.log(
          "Connection closed. Reason:",
          lastDisconnect?.error?.message || "unknown"
        );
        if (shouldReconnect) {
          console.log("Reconnecting...");
          startWhatsApp();
        } else {
          console.log("Logged out. Please delete dev_auth_info and restart.");
        }
      }
    });
  
    const lastMsg = new Map();
  
    sock.ev.on("messages.upsert", async (m) => {
      if (m.type !== "notify") return;
      const msg = m.messages[0];
      if (!msg.message || msg.key.fromMe) return;
  
      const sender = msg.key.remoteJid;
  
      if (sender.endsWith("@g.us")) return;
      if (EXCLUDED_CONTACTS.includes(sender)) return;
  
      let text = "";
      let isSticker = false;
      if (msg.message.conversation) text = msg.message.conversation;
      else if (msg.message.extendedTextMessage?.text)
        text = msg.message.extendedTextMessage.text;
      else if (msg.message.imageMessage?.caption)
        text = msg.message.imageMessage.caption;
      else if (msg.message.videoMessage?.caption)
        text = msg.message.videoMessage.caption;
      else if (msg.message.stickerMessage) {
        text = "[Sticker received]";
        isSticker = true;
      }
  
      if (!text.trim()) return;
  
      const now = Date.now();
      if (lastMsg.has(sender) && now - lastMsg.get(sender) < 2000) return;
      lastMsg.set(sender, now);
  
      console.log(`Message from ${sender}: ${text}`);
  
      if (!conversationHistory.has(sender)) conversationHistory.set(sender, []);
      const history = conversationHistory.get(sender);
  
      // Build messages array for Groq
      const messages = [
        {
          role: "system",
          content: isSticker
            ? "You are a friendly AI assistant that reacts naturally to messages. If the user sends a sticker, reply naturally as if reacting to it, funny or empathetic, but make sense in context. Keep replies short and conversational."
            : "You are a friendly AI assistant on WhatsApp. Reply naturally, humorously, and contextually. Keep replies short, conversational, and coherent with the previous conversation.",
        },
        ...history,
        { role: "user", content: text },
      ];
  
      try {
        const response = await fetch(
          "https://api.groq.com/openai/v1/chat/completions",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
            },
            body: JSON.stringify({
              model: "llama-3.1-8b-instant",
              messages,
              max_tokens: 200,
            }),
          }
        );
  
        const data = await response.json();
  
        if (data.error) {
          console.error("Groq API error:", data.error);
          await sock.sendMessage(sender, {
            text: "AI brain dey rest small. Try again later.",
          });
          return;
        }
  
        const aiReply =
          data.choices?.[0]?.message?.content || "Sorry, I got confused!";
  
        // Save conversation history in Groq format
        history.push({ role: "user", content: text });
        history.push({ role: "assistant", content: aiReply });
        if (history.length > HISTORY_LIMIT * 2) history.splice(0, 2);
        conversationHistory.set(sender, history);
  
        await sock.sendMessage(sender, { text: aiReply });
      } catch (err) {
        console.error("Error talking to Groq:", err);
        await sock.sendMessage(sender, {
          text: "AI brain dey rest small. Try again later.",
        });
      }
    });
  }
  
  startWhatsApp();