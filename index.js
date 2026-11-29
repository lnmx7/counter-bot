require('./env'); // يقرأ .env
const { Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, ChannelType, PermissionFlagsBits, Options, MessageFlags } = require('discord.js');

/* تقليل استهلاك الذاكرة: ما نخزّن إلا اللي يحتاجه البوت فعلاً */
const LEAN = {
  makeCache: Options.cacheWithLimits({ MessageManager: 0, GuildEmojiManager: 0, GuildStickerManager: 0, StageInstanceManager: 0, GuildScheduledEventManager: 0, GuildInviteManager: 0, GuildBanManager: 0, PresenceManager: 0, ReactionManager: 0, ReactionUserManager: 0, GuildMemberManager: { maxSize: 100, keepOverLimit: m => m.id === m.client.user?.id } }),
  sweepers: { users: { interval: 3600, filter: () => u => u.id !== u.client.user?.id } },
};

const fs = require('fs');

/* حفظ مؤجّل وآمن: يجمّع الكتابات (مرة كل 3 ثواني كحد أقصى) بدل إعادة كتابة الملف كاملاً مع كل حدث، ويحفظ فوراً عند الإغلاق */
const saveLater = (() => {
  const timers = new Map(), pend = new Map();
  const flush = f => { const g = pend.get(f); if (!g) return; pend.delete(f); try { fs.writeFileSync(f + '.tmp', JSON.stringify(g())); fs.renameSync(f + '.tmp', f); } catch (e) { console.error('save failed:', e.message); } };
  process.on('exit', () => { for (const f of [...pend.keys()]) flush(f); });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));
  return (f, get, ms = 3000) => { pend.set(f, get); if (!timers.has(f)) timers.set(f, setTimeout(() => { timers.delete(f); flush(f); }, ms).unref()); };
})();

const DB = 'counters.json';
const db = fs.existsSync(DB) ? JSON.parse(fs.readFileSync(DB, 'utf8')) : {};
const save = () => saveLater(DB, () => db);
/* كل الأرقام تنقرأ بدون Intents خاصة */
const client = new Client({ ...LEAN, intents: [GatewayIntentBits.Guilds] });

const KINDS = {
  members: ['👥 الأعضاء', g => g.memberCount],
  boosts: ['🚀 البوستات', g => g.premiumSubscriptionCount || 0],
  channels: ['💬 الرومات', g => g.channels.cache.filter(c => c.type !== ChannelType.GuildCategory).size],
  roles: ['🎭 الرتب', g => g.roles.cache.size - 1],
};

const cmds = [
  new SlashCommandBuilder().setName('counters-setup').setDescription('أنشئ رومات صوتية تعرض إحصائيات السيرفر').setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  new SlashCommandBuilder().setName('counters-remove').setDescription('احذف رومات الإحصائيات').setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
];

async function update(g) {
  const d = db[g.id]; if (!d) return;
  for (const [k, [label, fn]] of Object.entries(KINDS)) {
    const ch = g.channels.cache.get(d[k]); if (!ch) continue;
    const name = `${label}: ${fn(g)}`;
    if (ch.name !== name) await ch.setName(name).catch(() => {}); /* ديسكورد يسمح بتغيير الاسم مرتين كل 10 دقائق */
  }
}

client.on('interactionCreate', async i => {
  if (!i.isChatInputCommand()) return;
  if (i.commandName === 'counters-setup') {
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const cat = await i.guild.channels.create({ name: '📊 إحصائيات السيرفر', type: ChannelType.GuildCategory, position: 0 });
      const d = { category: cat.id };
      for (const [k, [label, fn]] of Object.entries(KINDS)) {
        const ch = await i.guild.channels.create({
          name: `${label}: ${fn(i.guild)}`, type: ChannelType.GuildVoice, parent: cat.id,
          permissionOverwrites: [{ id: i.guild.id, deny: [PermissionFlagsBits.Connect], allow: [PermissionFlagsBits.ViewChannel] }],
        });
        d[k] = ch.id;
      }
      db[i.guild.id] = d; save();
      i.editReply('✅ تم إنشاء رومات الإحصائيات، وتتحدث تلقائياً كل 10 دقائق');
    } catch (e) { i.editReply('❌ تعذّر الإنشاء، تأكد أن البوت عنده صلاحية إدارة الرومات'); }
  } else {
    const d = db[i.guild.id];
    if (!d) return i.reply({ content: 'ما فيه رومات إحصائيات', flags: MessageFlags.Ephemeral });
    await i.deferReply({ flags: MessageFlags.Ephemeral });
    for (const id of Object.values(d)) await i.guild.channels.cache.get(id)?.delete().catch(() => {});
    delete db[i.guild.id]; save();
    i.editReply('🗑️ تم حذف رومات الإحصائيات');
  }
});

client.once('ready', async () => {
  await new REST().setToken(process.env.DISCORD_TOKEN).put(Routes.applicationCommands(client.user.id), { body: cmds.map(c => c.toJSON()) });
  const all = () => client.guilds.cache.forEach(update);
  all(); setInterval(all, 10 * 60 * 1000 + 5000);
  console.log('Ready:', client.user.tag);
});
client.login(process.env.DISCORD_TOKEN);
