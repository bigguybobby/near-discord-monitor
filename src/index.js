require('dotenv').config();
const { Client, GatewayIntentBits, SlashCommandBuilder, REST, Routes, EmbedBuilder } = require('discord.js');
const { connect, keyStores } = require('near-api-js');
const Database = require('better-sqlite3');
const fetch = require('node-fetch');

const db = new Database('monitor.db');
db.exec(`
  CREATE TABLE IF NOT EXISTS price_alerts (id INTEGER PRIMARY KEY, guild_id TEXT, user_id TEXT, target_price REAL, direction TEXT, created_at DATETIME DEFAULT CURRENT_TIMESTAMP);
  CREATE TABLE IF NOT EXISTS watched_accounts (id INTEGER PRIMARY KEY, guild_id TEXT, channel_id TEXT, account_id TEXT, last_block INTEGER DEFAULT 0);
`);

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

// NEAR connection
let near;
async function getNear() {
  if (!near) {
    near = await connect({
      networkId: 'mainnet',
      nodeUrl: process.env.NEAR_RPC_URL || 'https://rpc.mainnet.near.org',
      keyStore: new keyStores.InMemoryKeyStore(),
    });
  }
  return near;
}

// Fetch NEAR price from CoinGecko
async function getNearPrice() {
  const res = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=near&vs_currencies=usd&include_24hr_change=true');
  const data = await res.json();
  return { price: data.near.usd, change24h: data.near.usd_24h_change };
}

// Fetch account info
async function getAccountInfo(accountId) {
  const n = await getNear();
  const account = await n.account(accountId);
  const balance = await account.getAccountBalance();
  return {
    total: (BigInt(balance.total) / BigInt(1e24)).toString(),
    staked: (BigInt(balance.stateStaked) / BigInt(1e24)).toString(),
    available: (BigInt(balance.available) / BigInt(1e24)).toString(),
  };
}

// Fetch validators
async function getValidators() {
  const n = await getNear();
  const result = await n.connection.provider.validators(null);
  return result.current_validators
    .sort((a, b) => BigInt(b.stake) - BigInt(a.stake))
    .slice(0, 10)
    .map(v => ({
      account: v.account_id,
      stake: (BigInt(v.stake) / BigInt(1e24)).toString(),
      blocks: v.num_produced_blocks,
    }));
}

// Fetch gas price
async function getGasPrice() {
  const n = await getNear();
  const result = await n.connection.provider.gasPrice(null);
  return (BigInt(result.gas_price) / BigInt(1e9)).toString();
}

// Fetch transaction
async function getTransaction(txHash) {
  try {
    const res = await fetch(`https://api.nearblocks.io/v1/txns/${txHash}`);
    const data = await res.json();
    if (data.txns && data.txns[0]) {
      const tx = data.txns[0];
      return {
        hash: tx.transaction_hash,
        signer: tx.signer_account_id,
        receiver: tx.receiver_account_id,
        status: tx.outcomes?.status || 'unknown',
        block: tx.included_in_block_hash,
      };
    }
  } catch (e) { /* fallback */ }
  return null;
}

// Register slash commands
const commands = [
  new SlashCommandBuilder().setName('near').setDescription('NEAR Protocol commands')
    .addSubcommand(sc => sc.setName('price').setDescription('Current NEAR price'))
    .addSubcommand(sc => sc.setName('wallet').setDescription('Check wallet balance')
      .addStringOption(o => o.setName('account').setDescription('NEAR account ID').setRequired(true)))
    .addSubcommand(sc => sc.setName('validators').setDescription('Top validators'))
    .addSubcommand(sc => sc.setName('gas').setDescription('Current gas price'))
    .addSubcommand(sc => sc.setName('tx').setDescription('Transaction details')
      .addStringOption(o => o.setName('hash').setDescription('Transaction hash').setRequired(true)))
    .addSubcommand(sc => sc.setName('alert').setDescription('Set price alert')
      .addNumberOption(o => o.setName('price').setDescription('Target price USD').setRequired(true)))
    .addSubcommand(sc => sc.setName('watch').setDescription('Watch account for transactions')
      .addStringOption(o => o.setName('account').setDescription('NEAR account ID').setRequired(true)))
];

client.once('ready', async () => {
  console.log(`Logged in as ${client.user.tag}`);
  const rest = new REST().setToken(process.env.DISCORD_BOT_TOKEN);
  await rest.put(Routes.applicationCommands(client.user.id), { body: commands.map(c => c.toJSON()) });
  console.log('Slash commands registered');

  // Start price alert checker (every 60s)
  setInterval(checkPriceAlerts, 60_000);
  // Start account watcher (every 120s)
  setInterval(checkWatchedAccounts, 120_000);
});

client.on('interactionCreate', async interaction => {
  if (!interaction.isChatInputCommand() || interaction.commandName !== 'near') return;
  const sub = interaction.options.getSubcommand();

  try {
    if (sub === 'price') {
      const { price, change24h } = await getNearPrice();
      const emoji = change24h >= 0 ? '📈' : '📉';
      const embed = new EmbedBuilder()
        .setTitle(`${emoji} NEAR Price`)
        .setColor(change24h >= 0 ? 0x00ff00 : 0xff0000)
        .addFields(
          { name: 'Price', value: `$${price.toFixed(4)}`, inline: true },
          { name: '24h Change', value: `${change24h.toFixed(2)}%`, inline: true },
        )
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });

    } else if (sub === 'wallet') {
      const accountId = interaction.options.getString('account');
      const info = await getAccountInfo(accountId);
      const embed = new EmbedBuilder()
        .setTitle(`💰 ${accountId}`)
        .setColor(0x6366f1)
        .addFields(
          { name: 'Total', value: `${info.total} NEAR`, inline: true },
          { name: 'Available', value: `${info.available} NEAR`, inline: true },
          { name: 'Staked', value: `${info.staked} NEAR`, inline: true },
        )
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });

    } else if (sub === 'validators') {
      const validators = await getValidators();
      const embed = new EmbedBuilder()
        .setTitle('🏛️ Top 10 Validators')
        .setColor(0x6366f1)
        .setDescription(validators.map((v, i) =>
          `**${i + 1}.** \`${v.account}\` — ${Number(v.stake).toLocaleString()} NEAR (${v.blocks} blocks)`
        ).join('\n'))
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });

    } else if (sub === 'gas') {
      const gasPrice = await getGasPrice();
      await interaction.reply(`⛽ Gas price: **${gasPrice} Ggas**`);

    } else if (sub === 'tx') {
      const hash = interaction.options.getString('hash');
      const tx = await getTransaction(hash);
      if (!tx) return interaction.reply('❌ Transaction not found');
      const embed = new EmbedBuilder()
        .setTitle('🔍 Transaction')
        .setColor(0x6366f1)
        .addFields(
          { name: 'Hash', value: `\`${tx.hash.slice(0, 16)}...\`` },
          { name: 'From', value: tx.signer, inline: true },
          { name: 'To', value: tx.receiver, inline: true },
          { name: 'Status', value: tx.status },
        )
        .setTimestamp();
      await interaction.reply({ embeds: [embed] });

    } else if (sub === 'alert') {
      const targetPrice = interaction.options.getNumber('price');
      const { price: currentPrice } = await getNearPrice();
      const direction = targetPrice > currentPrice ? 'above' : 'below';
      db.prepare('INSERT INTO price_alerts (guild_id, user_id, target_price, direction) VALUES (?, ?, ?, ?)')
        .run(interaction.guildId, interaction.user.id, targetPrice, direction);
      await interaction.reply(`🔔 Alert set: notify when NEAR goes ${direction} $${targetPrice}`);

    } else if (sub === 'watch') {
      const accountId = interaction.options.getString('account');
      db.prepare('INSERT INTO watched_accounts (guild_id, channel_id, account_id) VALUES (?, ?, ?)')
        .run(interaction.guildId, interaction.channelId, accountId);
      await interaction.reply(`👁️ Watching \`${accountId}\` for transactions`);
    }
  } catch (err) {
    console.error(err);
    const msg = err.message?.includes('does not exist') ? '❌ Account not found' : '❌ Error fetching data';
    if (interaction.replied) await interaction.followUp(msg);
    else await interaction.reply(msg);
  }
});

async function checkPriceAlerts() {
  try {
    const { price } = await getNearPrice();
    const triggered = db.prepare(
      "SELECT * FROM price_alerts WHERE (direction = 'above' AND ? >= target_price) OR (direction = 'below' AND ? <= target_price)"
    ).all(price, price);
    for (const alert of triggered) {
      try {
        const user = await client.users.fetch(alert.user_id);
        await user.send(`🔔 NEAR price alert! Price is now $${price.toFixed(4)} (target: $${alert.target_price})`);
      } catch (e) { /* DMs might be closed */ }
      db.prepare('DELETE FROM price_alerts WHERE id = ?').run(alert.id);
    }
  } catch (e) { /* rate limited or API down */ }
}

async function checkWatchedAccounts() {
  // Placeholder — would check nearblocks API for new txs on watched accounts
  // and post to the configured channel
}

client.login(process.env.DISCORD_BOT_TOKEN);
