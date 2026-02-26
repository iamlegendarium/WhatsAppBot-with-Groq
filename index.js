const {
    makeWASocket,
    useMultiFileAuthState,
    fetchLatestBaileysVersion,
    downloadMediaMessage,
  } = require("@whiskeysockets/baileys");
  const qrcode = require("qrcode-terminal");
  const fetch = require("node-fetch");
  const cron = require("node-cron");
  const Database = require("better-sqlite3");
  require("dotenv").config();
  
  // API keys from .env
  const GROQ_API_KEY = process.env.GROQ_API_KEY;
  const GOOGLE_MAPS_API_KEY = process.env.GOOGLE_MAPS_API_KEY;
  const OPENWEATHER_API_KEY = process.env.OPENWEATHER_API_KEY;
  const GNEWS_API_KEY = process.env.GNEWS_API_KEY;
  const HISTORY_LIMIT = 10;
  const EXCLUDED_CONTACTS = ["234@s.whatsapp.net"];
  
  // Database setup
  const db = new Database("bot_memory.db");
  
  // Create tables if they don't exist
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      jid TEXT PRIMARY KEY,
      name TEXT,
      language TEXT DEFAULT 'en',
      tone TEXT DEFAULT 'casual',
      seen_welcome INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jid TEXT,
      role TEXT,
      content TEXT,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  
    CREATE TABLE IF NOT EXISTS leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jid TEXT,
      name TEXT,
      email TEXT,
      interest TEXT,
      captured_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  
    CREATE TABLE IF NOT EXISTS appointments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jid TEXT,
      name TEXT,
      date TEXT,
      time TEXT,
      reason TEXT,
      status TEXT DEFAULT 'pending',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  
    CREATE TABLE IF NOT EXISTS scheduled_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      jid TEXT,
      message TEXT,
      cron_expr TEXT,
      label TEXT,
      active INTEGER DEFAULT 1,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);
  
  // Migrate existing database: add seen_welcome column if it doesn't exist
  try {
    db.prepare("ALTER TABLE users ADD COLUMN seen_welcome INTEGER DEFAULT 0").run();
    console.log("Database migrated: added seen_welcome column");
  } catch (e) {
    // Column already exists, no action needed
  }
  
  // Product catalog — customize these for your business
  const PRODUCTS = [
    {
      id: 1,
      name: "Basic Plan",
      price: "15,000/month",
      description: "Perfect for individuals. Includes 5 projects, email support.",
    },
    {
      id: 2,
      name: "Pro Plan",
      price: "35,000/month",
      description: "For growing teams. Includes 20 projects, priority support, analytics.",
    },
    {
      id: 3,
      name: "Enterprise Plan",
      price: "Custom pricing",
      description: "For large businesses. Unlimited projects, dedicated support, SLA.",
    },
    {
      id: 4,
      name: "One-time Setup",
      price: "50,000",
      description: "Full system setup and onboarding. One-time fee.",
    },
  ];
  
  // FAQ knowledge base — customize these for your business
  const FAQ = {
    hours: "We are open Monday to Friday, 9am - 6pm WAT.",
    contact: "You can reach us at info@yourbusiness.com or call +234xxxxxxxxxx.",
    location: "We are based in Lagos, Nigeria.",
    services: "We offer software development, AI integration, and digital consulting. Type !catalog to see our plans.",
    refund: "We offer a 7-day money-back guarantee on all plans. Contact us to initiate.",
    delivery: "Digital products are delivered instantly after payment confirmation.",
  };
  
  // Welcome message shown to first-time users
  const WELCOME_TEXT = `Welcome! I am your AI assistant.
  
  Here is what I can help you with:
  
  *General*
  !help - Show this menu
  !setname [your name] - Tell me your name
  !forget - Clear conversation history
  
  *Info and Lookup*
  !weather [city] - Get weather forecast
  !map [place] - Find a location on Google Maps
  !news [topic] - Get latest news headlines
  !crypto [coin] - Get cryptocurrency price
  
  *Business*
  !catalog - View our products and pricing
  !book - Book an appointment
  !myappointments - View your bookings
  
  *Scheduled Messages*
  !schedule daily 08:00 | Your message - Set a daily reminder
  !schedule weekly 09:00 | Your message - Set a weekly reminder
  
  You can also just chat normally and I will respond.`;
  
  const HELP_TEXT = WELCOME_TEXT;
  
  // Tracks multi-step appointment booking state per user
  const bookingState = new Map();
  
  function getBookingStep(jid) {
    return bookingState.get(jid) || null;
  }
  
  function setBookingStep(jid, data) {
    bookingState.set(jid, data);
  }
  
  function clearBookingStep(jid) {
    bookingState.delete(jid);
  }
  
  // Handles the multi-step appointment booking conversation flow
  async function handleBookingFlow(jid, text, sock) {
    const state = getBookingStep(jid);
    if (!state) return false;
  
    switch (state.step) {
      case "name":
        setBookingStep(jid, { ...state, name: text, step: "date" });
        await sock.sendMessage(jid, {
          text: `Great, ${text}. What date works for you?\n\nFormat: DD/MM/YYYY (e.g. 15/03/2025)`,
        });
        return true;
  
      case "date":
        if (!/^\d{2}\/\d{2}\/\d{4}$/.test(text)) {
          await sock.sendMessage(jid, {
            text: "Please use the format DD/MM/YYYY (e.g. 15/03/2025)",
          });
          return true;
        }
        setBookingStep(jid, { ...state, date: text, step: "time" });
        await sock.sendMessage(jid, {
          text: "What time works for you?\n\nFormat: HH:MM AM/PM (e.g. 10:30 AM)",
        });
        return true;
  
      case "time":
        setBookingStep(jid, { ...state, time: text, step: "reason" });
        await sock.sendMessage(jid, {
          text: "Almost done. Briefly describe the reason for your appointment:",
        });
        return true;
  
      case "reason": {
        const booking = { ...state, reason: text };
        db.prepare(
          "INSERT INTO appointments (jid, name, date, time, reason) VALUES (?, ?, ?, ?, ?)"
        ).run(jid, booking.name, booking.date, booking.time, booking.reason);
        clearBookingStep(jid);
        await sock.sendMessage(jid, {
          text:
            `*Appointment Booked*\n\n` +
            `Name: ${booking.name}\n` +
            `Date: ${booking.date}\n` +
            `Time: ${booking.time}\n` +
            `Reason: ${booking.reason}\n\n` +
            `We will confirm your appointment shortly. Thank you.`,
        });
        console.log(`New appointment from ${jid}:`, booking);
        return true;
      }
    }
    return false;
  }
  
  // Get a user record from the database
  function getUser(jid) {
    return db.prepare("SELECT * FROM users WHERE jid = ?").get(jid);
  }
  
  // Insert a new user or update existing user fields
  function upsertUser(jid, data = {}) {
    const existing = getUser(jid);
    if (!existing) {
      db.prepare(
        "INSERT INTO users (jid, name, language, tone, seen_welcome) VALUES (?, ?, ?, ?, ?)"
      ).run(jid, data.name || null, data.language || "en", data.tone || "casual", 0);
    } else if (Object.keys(data).length) {
      const fields = Object.keys(data).map((k) => `${k} = ?`).join(", ");
      db.prepare(`UPDATE users SET ${fields} WHERE jid = ?`).run(...Object.values(data), jid);
    }
  }
  
  // Get the last N conversation messages for a user
  function getHistory(jid) {
    const rows = db
      .prepare(
        "SELECT role, content FROM messages WHERE jid = ? ORDER BY timestamp DESC LIMIT ?"
      )
      .all(jid, HISTORY_LIMIT * 2);
    return rows.reverse();
  }
  
  // Save a message to the database, keeping only the last 50 per user
  function saveMessage(jid, role, content) {
    db.prepare("INSERT INTO messages (jid, role, content) VALUES (?, ?, ?)").run(jid, role, content);
    db.prepare(`
      DELETE FROM messages WHERE jid = ? AND id NOT IN (
        SELECT id FROM messages WHERE jid = ? ORDER BY timestamp DESC LIMIT 50
      )
    `).run(jid, jid);
  }
  
  // Parse incoming text and return a command object if matched
  function detectCommand(text) {
    const t = text.trim().toLowerCase();
    if (t.startsWith("!weather ")) return { cmd: "weather", arg: text.slice(9).trim() };
    if (t.startsWith("!map ") || t.startsWith("!maps "))
      return { cmd: "map", arg: text.slice(t.indexOf(" ") + 1).trim() };
    if (t.startsWith("!news"))
      return { cmd: "news", arg: text.slice(5).trim() || "technology" };
    if (t.startsWith("!crypto ")) return { cmd: "crypto", arg: text.slice(8).trim() };
    if (t === "!catalog" || t === "!products") return { cmd: "catalog" };
    if (t === "!book" || t === "!appointment") return { cmd: "book" };
    if (t.startsWith("!schedule ")) return { cmd: "schedule", arg: text.slice(10).trim() };
    if (t === "!myappointments") return { cmd: "myappointments" };
    if (t.startsWith("!setname ")) return { cmd: "setname", arg: text.slice(9).trim() };
    if (t === "!forget") return { cmd: "forget" };
    if (t === "!help") return { cmd: "help" };
    return null;
  }
  
  // Fetch current weather for a city using OpenWeatherMap
  async function getWeather(city) {
    if (!OPENWEATHER_API_KEY)
      return "Weather is not configured. Add OPENWEATHER_API_KEY to your .env file.";
    try {
      const res = await fetch(
        `https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(city)}&appid=${OPENWEATHER_API_KEY}&units=metric`
      );
      const data = await res.json();
      if (data.cod !== 200)
        return `Could not find weather for "${city}". Try a different city name.`;
      const { name, main, weather, wind } = data;
      return (
        `*Weather in ${name}*\n\n` +
        `Temp: ${main.temp}C (feels like ${main.feels_like}C)\n` +
        `Condition: ${weather[0].description}\n` +
        `Humidity: ${main.humidity}%\n` +
        `Wind: ${wind.speed} m/s`
      );
    } catch {
      return "Failed to fetch weather. Try again later.";
    }
  }
  
  // Look up a location using Google Maps Places API
  async function getMapLink(query) {
    const fallback = `*${query}*\n\nhttps://www.google.com/maps/search/${encodeURIComponent(query)}`;
    if (!GOOGLE_MAPS_API_KEY) return fallback;
    try {
      const res = await fetch(
        `https://maps.googleapis.com/maps/api/place/findplacefromtext/json?input=${encodeURIComponent(query)}&inputtype=textquery&fields=name,formatted_address,geometry,rating,opening_hours&key=${GOOGLE_MAPS_API_KEY}`
      );
      const data = await res.json();
      if (!data.candidates?.length) return fallback;
      const place = data.candidates[0];
      const { lat, lng } = place.geometry.location;
      const mapsUrl = `https://www.google.com/maps?q=${lat},${lng}`;
      let reply = `*${place.name}*\n${place.formatted_address}\n`;
      if (place.rating) reply += `Rating: ${place.rating}/5\n`;
      if (place.opening_hours?.open_now !== undefined)
        reply += place.opening_hours.open_now ? "Status: Open now\n" : "Status: Closed now\n";
      reply += `\nDirections: ${mapsUrl}`;
      return reply;
    } catch {
      return fallback;
    }
  }
  
  // Fetch latest news headlines using GNews API
  async function getNews(topic) {
    try {
      if (!GNEWS_API_KEY) throw new Error("no key");
      const res = await fetch(
        `https://gnews.io/api/v4/search?q=${encodeURIComponent(topic)}&lang=en&max=3&apikey=${GNEWS_API_KEY}`
      );
      const data = await res.json();
      if (!data.articles?.length) throw new Error("no articles");
      let reply = `*Latest news on "${topic}"*\n\n`;
      data.articles.slice(0, 3).forEach((a, i) => {
        reply += `${i + 1}. *${a.title}*\n${a.source.name} - ${new Date(a.publishedAt).toLocaleDateString()}\n${a.url}\n\n`;
      });
      return reply.trim();
    } catch {
      return `Search "${topic}" news here:\nhttps://news.google.com/search?q=${encodeURIComponent(topic)}`;
    }
  }
  
  // Fetch live cryptocurrency price from CoinGecko (free, no key needed)
  async function getCryptoPrice(coin) {
    try {
      const idMap = { btc: "bitcoin", eth: "ethereum", sol: "solana", bnb: "binancecoin", usdt: "tether" };
      const id = idMap[coin.toLowerCase()] || coin.toLowerCase();
      const res = await fetch(
        `https://api.coingecko.com/api/v3/simple/price?ids=${id}&vs_currencies=usd,ngn&include_24hr_change=true`
      );
      const data = await res.json();
      const coinData = data[id];
      if (!coinData)
        return `Could not find price for "${coin}". Try: bitcoin, ethereum, solana, bnb`;
      const change = coinData.usd_24h_change?.toFixed(2);
      const direction = change >= 0 ? "Up" : "Down";
      return (
        `*${coin.toUpperCase()} Price*\n\n` +
        `USD: $${coinData.usd?.toLocaleString()}\n` +
        `NGN: ${coinData.ngn?.toLocaleString()}\n` +
        `24h change: ${direction} ${Math.abs(change)}%`
      );
    } catch {
      return "Failed to fetch crypto price. Try again later.";
    }
  }
  
  // Build and return the product catalog message
  function getCatalog() {
    let reply = `*Our Products and Plans*\n\n`;
    PRODUCTS.forEach((p) => {
      reply += `*${p.id}. ${p.name}* - ${p.price}\n${p.description}\n\n`;
    });
    reply += `To order or ask about a product, just type its name or say "I am interested in [plan name]"`;
    return reply;
  }
  
  // Detect emotional tone of a message to adjust AI response style
  function detectSentiment(text) {
    const lower = text.toLowerCase();
    const neg = ["angry", "upset", "frustrated", "annoyed", "terrible", "horrible", "hate", "worst", "bad", "useless"];
    const pos = ["great", "amazing", "love", "excellent", "perfect", "awesome", "wonderful", "thanks", "thank you"];
    const sad = ["sad", "depressed", "lonely", "unhappy", "crying", "hopeless", "miserable"];
    if (sad.some((w) => lower.includes(w))) return "sad";
    if (neg.some((w) => lower.includes(w))) return "negative";
    if (pos.some((w) => lower.includes(w))) return "positive";
    return "neutral";
  }
  
  // Detect and save email addresses from messages as leads
  function extractLead(text, jid) {
    const emailMatch = text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    if (emailMatch) {
      const existing = db.prepare("SELECT * FROM leads WHERE jid = ?").get(jid);
      if (!existing) {
        const user = getUser(jid);
        db.prepare(
          "INSERT INTO leads (jid, name, email, interest) VALUES (?, ?, ?, ?)"
        ).run(jid, user?.name || null, emailMatch[0], text.slice(0, 150));
        console.log(`Lead captured from ${jid}: ${emailMatch[0]}`);
      }
    }
  }
  
  // Check if a message matches any FAQ keyword and return the answer
  function detectFAQ(text) {
    const lower = text.toLowerCase();
    for (const [keyword, answer] of Object.entries(FAQ)) {
      if (lower.includes(keyword)) return answer;
    }
    return null;
  }
  
  // Transcribe a voice note buffer using Groq Whisper API
  async function transcribeAudio(audioBuffer) {
    try {
      const FormData = require("form-data");
      const form = new FormData();
      form.append("file", audioBuffer, { filename: "audio.ogg", contentType: "audio/ogg" });
      form.append("model", "whisper-large-v3");
      form.append("response_format", "text");
      const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
        method: "POST",
        headers: { Authorization: `Bearer ${GROQ_API_KEY}`, ...form.getHeaders() },
        body: form,
      });
      return (await res.text()).trim();
    } catch (e) {
      console.error("Transcription error:", e);
      return null;
    }
  }
  
  // Send message history and current input to Groq and return AI reply
  async function getAIReply(jid, userMessage, sentiment) {
    const history = getHistory(jid);
    const user = getUser(jid);
    const userName = user?.name ? `The user's name is ${user.name}.` : "";
  
    let systemPrompt = `You are a friendly, intelligent WhatsApp AI assistant for a business. Reply naturally and conversationally. Keep responses concise (under 200 words). Use WhatsApp bold formatting (*bold*) sparingly when helpful. ${userName} If users ask about products or pricing, tell them to type !catalog. If they want to book an appointment, tell them to type !book.`;
  
    if (sentiment === "sad")
      systemPrompt += " The user seems sad. Be extra warm, empathetic, and supportive.";
    else if (sentiment === "negative")
      systemPrompt += " The user seems frustrated. Be calm, understanding, and solution-focused.";
    else if (sentiment === "positive")
      systemPrompt += " The user is in a good mood. Match their energy and be upbeat.";
  
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${GROQ_API_KEY}`,
      },
      body: JSON.stringify({
        model: "llama-3.1-8b-instant",
        messages: [
          { role: "system", content: systemPrompt },
          ...history,
          { role: "user", content: userMessage },
        ],
        max_tokens: 300,
      }),
    });
  
    const data = await res.json();
    if (data.error) throw new Error(data.error.message);
    return data.choices?.[0]?.message?.content || "Sorry, I got confused!";
  }
  
  // Track active cron jobs by schedule ID
  const activeSchedules = new Map();
  
  // Parse a schedule command string into cron expression and message
  function parseScheduleCommand(arg) {
    const match = arg.match(/^(daily|weekly)\s+(\d{2}:\d{2})\s*\|\s*(.+)$/i);
    if (!match) return null;
    const [, freq, time, message] = match;
    const [hour, minute] = time.split(":");
    const cronExpr =
      freq.toLowerCase() === "daily"
        ? `${minute} ${hour} * * *`
        : `${minute} ${hour} * * 1`;
    return { freq, time, message: message.trim(), cronExpr };
  }
  
  // Load all active scheduled messages from DB and register cron jobs
  function loadScheduledMessages(sock) {
    const schedules = db.prepare("SELECT * FROM scheduled_messages WHERE active = 1").all();
    schedules.forEach((s) => startSchedule(s.id, s.jid, s.message, s.cron_expr, sock));
    console.log(`Loaded ${schedules.length} scheduled messages`);
  }
  
  // Register a cron job for a scheduled message
  function startSchedule(id, jid, message, cronExpr, sock) {
    if (activeSchedules.has(id)) activeSchedules.get(id).stop();
    const task = cron.schedule(cronExpr, async () => {
      try {
        await sock.sendMessage(jid, { text: message });
        console.log(`Sent scheduled message to ${jid}`);
      } catch (e) {
        console.error("Schedule send error:", e);
      }
    });
    activeSchedules.set(id, task);
  }
  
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
        console.log("Scan QR code:");
        qrcode.generate(qr, { small: true });
      }
      if (connection === "open") {
        console.log("WhatsApp connected!");
        loadScheduledMessages(sock);
      }
      if (connection === "close") {
        const shouldReconnect = lastDisconnect?.error?.output?.statusCode !== 401;
        console.log("Connection closed:", lastDisconnect?.error?.message || "unknown");
        if (shouldReconnect) {
          console.log("Reconnecting...");
          startWhatsApp();
        } else {
          console.log("Logged out. Delete dev_auth_info and restart.");
        }
      }
    });
  
    // Prevent duplicate handling of messages sent in rapid succession
    const lastMsg = new Map();
  
    sock.ev.on("messages.upsert", async (m) => {
      if (m.type !== "notify") return;
      const msg = m.messages[0];
      if (!msg.message || msg.key.fromMe) return;
  
      const sender = msg.key.remoteJid;
      if (sender.endsWith("@g.us")) return;
      if (EXCLUDED_CONTACTS.includes(sender)) return;
  
      const now = Date.now();
      if (lastMsg.has(sender) && now - lastMsg.get(sender) < 2000) return;
      lastMsg.set(sender, now);
  
      upsertUser(sender);
      const user = getUser(sender);
  
      let text = "";
      let isSticker = false;
      let audioBuffer = null;
  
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
      } else if (msg.message.audioMessage) {
        try {
          audioBuffer = await downloadMediaMessage(msg, "buffer", {});
        } catch (e) {
          console.error("Audio download error:", e);
        }
      }
  
      // Handle voice note transcription before any other processing
      if (audioBuffer) {
        await sock.sendMessage(sender, { text: "Transcribing your voice note..." });
        const transcription = await transcribeAudio(audioBuffer);
        if (transcription) {
          text = transcription;
          await sock.sendMessage(sender, { text: `*You said:* ${transcription}` });
        } else {
          await sock.sendMessage(sender, { text: "Sorry, I could not transcribe that voice note." });
          return;
        }
      }
  
      if (!text.trim()) return;
  
      console.log(`${sender}: ${text}`);
  
      // Show welcome message and command list to first-time users
      if (!user?.seen_welcome) {
        upsertUser(sender, { seen_welcome: 1 });
        await sock.sendMessage(sender, { text: WELCOME_TEXT });
        await new Promise((r) => setTimeout(r, 1500));
      }
  
      // Check if user is in the middle of booking an appointment
      const handledByBooking = await handleBookingFlow(sender, text, sock);
      if (handledByBooking) return;
  
      // Check for bot commands starting with !
      const command = detectCommand(text);
      if (command) {
        let reply = "";
  
        switch (command.cmd) {
          case "help":
            reply = HELP_TEXT;
            break;
  
          case "weather":
            await sock.sendMessage(sender, { text: `Checking weather for ${command.arg}...` });
            reply = await getWeather(command.arg);
            break;
  
          case "map":
            await sock.sendMessage(sender, { text: `Looking up ${command.arg}...` });
            reply = await getMapLink(command.arg);
            break;
  
          case "news":
            await sock.sendMessage(sender, { text: `Fetching news about ${command.arg}...` });
            reply = await getNews(command.arg);
            break;
  
          case "crypto":
            await sock.sendMessage(sender, { text: `Fetching ${command.arg} price...` });
            reply = await getCryptoPrice(command.arg);
            break;
  
          case "catalog":
            reply = getCatalog();
            break;
  
          case "book":
            setBookingStep(sender, { step: "name" });
            reply = `*Book an Appointment*\n\nLet's get you scheduled. First, what is your full name?`;
            break;
  
          case "myappointments": {
            const appts = db
              .prepare("SELECT * FROM appointments WHERE jid = ? ORDER BY created_at DESC LIMIT 5")
              .all(sender);
            if (!appts.length) {
              reply = "You have no appointments yet. Type !book to schedule one.";
            } else {
              reply = `*Your Appointments*\n\n`;
              appts.forEach((a, i) => {
                reply += `${i + 1}. ${a.date} at ${a.time}\nReason: ${a.reason}\nStatus: ${a.status}\n\n`;
              });
            }
            break;
          }
  
          case "schedule": {
            const parsed = parseScheduleCommand(command.arg);
            if (!parsed) {
              reply =
                "Invalid format. Use:\n!schedule daily 08:00 | Your message\n!schedule weekly 09:00 | Your message";
            } else {
              const result = db
                .prepare(
                  "INSERT INTO scheduled_messages (jid, message, cron_expr, label) VALUES (?, ?, ?, ?)"
                )
                .run(sender, parsed.message, parsed.cronExpr, `${parsed.freq} at ${parsed.time}`);
              startSchedule(result.lastInsertRowid, sender, parsed.message, parsed.cronExpr, sock);
              reply = `Scheduled. I will send you this message *${parsed.freq}* at *${parsed.time}*:\n\n"${parsed.message}"`;
            }
            break;
          }
  
          case "forget":
            db.prepare("DELETE FROM messages WHERE jid = ?").run(sender);
            reply = "Memory cleared. Starting fresh.";
            break;
  
          case "setname":
            upsertUser(sender, { name: command.arg });
            reply = `Nice to meet you, *${command.arg}*. I will remember your name.`;
            break;
        }
  
        if (reply) {
          await sock.sendMessage(sender, { text: reply });
          saveMessage(sender, "user", text);
          saveMessage(sender, "assistant", reply);
        }
        return;
      }
  
      // Check if message matches a FAQ keyword before calling AI
      const faqAnswer = detectFAQ(text);
      if (faqAnswer) {
        await sock.sendMessage(sender, { text: faqAnswer });
        saveMessage(sender, "user", text);
        saveMessage(sender, "assistant", faqAnswer);
        return;
      }
  
      // Passively capture any email addresses shared in conversation
      extractLead(text, sender);
  
      // Detect emotional tone to personalize AI response
      const sentiment = isSticker ? "neutral" : detectSentiment(text);
  
      // Fall through to AI for all normal conversation
      try {
        const aiMessage = isSticker
          ? "[User sent a sticker - react naturally and humorously]"
          : text;
        const aiReply = await getAIReply(sender, aiMessage, sentiment);
        saveMessage(sender, "user", text);
        saveMessage(sender, "assistant", aiReply);
        await sock.sendMessage(sender, { text: aiReply });
      } catch (err) {
        console.error("AI error:", err);
        await sock.sendMessage(sender, {
          text: "Something went wrong on my end. Please try again later.",
        });
      }
    });
  }
  
  startWhatsApp();