# WhatsApp AI Bot

An advanced WhatsApp bot powered by Groq AI (Llama 3.1) with long-term memory, voice transcription, appointment booking, scheduled messages, and live data integrations.

## Features

- AI chat using Groq (llama-3.1-8b-instant) — fast, free responses
- Long-term memory per user stored in SQLite — remembers names and conversation history across restarts
- Voice note transcription using Groq Whisper
- Sentiment detection — bot adjusts tone based on emotional context
- Appointment booking — multi-step conversation flow saved to database
- Product catalog — display your products and pricing on demand
- Lead capture — automatically detects and saves email addresses from conversations
- FAQ auto-replies — keyword-triggered answers to common questions
- Scheduled messages — users can set daily or weekly reminders
- Google Maps lookup — find places and get directions
- Live weather — current conditions for any city
- News headlines — latest news on any topic
- Crypto prices — live USD and NGN prices from CoinGecko

## Requirements

- Node.js v18 or higher
- A WhatsApp account to link
- Groq API key (free at console.groq.com)

## Installation

```bash
git clone https://github.com/yourusername/your-repo.git
cd your-repo
npm install
```

## Configuration

Create a `.env` file in the root directory:

```
GROQ_API_KEY=your_groq_key_here
GOOGLE_MAPS_API_KEY=your_key_here
OPENWEATHER_API_KEY=your_key_here
GNEWS_API_KEY=your_key_here
```

Only `GROQ_API_KEY` is required. All other keys are optional — features will gracefully fall back to Google search links if keys are not provided.

### Where to get API keys

| Service | URL | Cost |
|---|---|---|
| Groq (AI + Whisper) | console.groq.com | Free |
| Google Maps | console.cloud.google.com | Free tier |
| OpenWeatherMap | openweathermap.org/api | Free tier |
| GNews | gnews.io | Free tier (100 req/day) |
| CoinGecko (crypto) | No key needed | Free |

## Running the bot

```bash
npm start
```

Scan the QR code that appears in the terminal using WhatsApp on your phone: Settings > Linked Devices > Link a Device.

## Running on a server with PM2

```bash
npm install -g pm2
pm2 start index.js --name whatsapp-bot
pm2 save
pm2 startup
```

To view logs:
```bash
pm2 logs whatsapp-bot
```

## Customization

### Change the AI personality

Edit the `systemPrompt` inside the `getAIReply` function.

### Update products and pricing

Edit the `PRODUCTS` array near the top of `index.js`.

### Update FAQ responses

Edit the `FAQ` object near the top of `index.js`. Add any keyword and its response as a key-value pair.

### Exclude contacts

Add phone numbers to the `EXCLUDED_CONTACTS` array in the format `234xxxxxxxxxx@s.whatsapp.net`.

## Commands

| Command | Description |
|---|---|
| `!help` | Show the command menu |
| `!setname [name]` | Tell the bot your name |
| `!forget` | Clear your conversation history |
| `!weather [city]` | Get current weather |
| `!map [place]` | Find a location on Google Maps |
| `!news [topic]` | Get latest news headlines |
| `!crypto [coin]` | Get live cryptocurrency price |
| `!catalog` | View products and pricing |
| `!book` | Start appointment booking flow |
| `!myappointments` | View your booked appointments |
| `!schedule daily 08:00 \| message` | Set a daily scheduled message |
| `!schedule weekly 09:00 \| message` | Set a weekly scheduled message |

First-time users automatically receive the command list when they send their first message.

## Database

The bot uses SQLite (`bot_memory.db`) with the following tables:

- `users` — stores user name, preferences, and welcome state
- `messages` — conversation history per user (last 50 messages)
- `leads` — captured email addresses
- `appointments` — booked appointments
- `scheduled_messages` — active scheduled message configs

The database is created automatically on first run and migrated safely on updates.

## Files to never commit

Make sure your `.gitignore` includes:

```
node_modules/
.env
dev_auth_info/
bot_memory.db
```

## License

MIT