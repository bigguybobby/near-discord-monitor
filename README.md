# NEAR Discord Monitor Bot

A Discord bot that monitors and provides NEAR Protocol information to community servers.

## Features

- **Price Tracking**: Real-time NEAR price updates via `/near price`
- **Wallet Lookup**: Check any NEAR wallet balance via `/near wallet <account>`
- **Transaction Monitor**: Track transactions for watched accounts
- **Validator Info**: View validator stats via `/near validators`
- **Block Explorer**: Quick block/tx lookups via `/near tx <hash>`
- **Alerts**: Set price alerts and whale transaction notifications

## Setup

```bash
npm install
cp .env.example .env
# Add your DISCORD_BOT_TOKEN and configure channels
npm start
```

## Environment Variables

| Variable | Description |
|----------|-------------|
| `DISCORD_BOT_TOKEN` | Discord bot token |
| `NEAR_RPC_URL` | NEAR RPC endpoint (default: mainnet) |
| `ALERT_CHANNEL_ID` | Channel for automated alerts |
| `WHALE_THRESHOLD` | Min NEAR amount for whale alerts (default: 100000) |

## Commands

| Command | Description |
|---------|-------------|
| `/near price` | Current NEAR price + 24h change |
| `/near wallet <account>` | Account balance & staking info |
| `/near tx <hash>` | Transaction details |
| `/near validators` | Top validators by stake |
| `/near gas` | Current gas price |
| `/near alert <price>` | Set price alert |
| `/near watch <account>` | Watch account for transactions |

## Architecture

- Discord.js v14 for bot framework
- NEAR JSON-RPC for blockchain data
- CoinGecko API for price data
- SQLite for alert/watch persistence

## License

MIT
