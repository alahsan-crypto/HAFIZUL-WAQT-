// AL AHSAN NAMAZ Telegram bot: one webhook update → replies. Pure apart from the injected deps,
// so the whole conversation flow is unit-tested with a fake Telegram API and a fake store.
//
// deps = {
//   api(method, params)               Telegram Bot API call (returns result, throws on error)
//   store: { registerUpdate, finishUpdate, consumeLink, accountByTg, updatePrefs, setLocation, setBlocked, disconnect }
//   hash(text) -> hex sha256          times(location, date) -> prayer times
//   settings, siteUrl, botUsername, defaultLocation, now()
// }
import { PRAYER_LABELS, addDays, zonedDateString } from "./prayerCore.js";
import {
  districtByIndex, districtKeyboard, districtLocation, divisionKeyboard, esc, fajrMessage, helpMessage, isLinkToken, lang2,
  mainKeyboard, namazMessage, normalizeTgSettings, parseCommand, prefPatch, settingsKeyboard, timetableMessage,
} from "./telegramCore.js";

const T = (lang, bn, en) => (lang === "en" ? en : bn);

function connectButton(siteUrl, lang) {
  if (!siteUrl) return undefined;
  return { inline_keyboard: [[{ text: T(lang, "🔗 ওয়েবসাইটে অ্যাকাউন্ট যুক্ত করুন", "🔗 Link my website account"), url: `${siteUrl}/namaz/notifications#telegram` }]] };
}

function settingsText(ctx, lang) {
  const loc = ctx.account ? "" : `\n\n${T(lang, "ব্যক্তিগত সেটিংস পেতে আগে ওয়েবসাইটের অ্যাকাউন্ট যুক্ত করুন: /connect", "Link your website account first to change settings: /connect")}`;
  return `⚙️ <b>${T(lang, "Telegram নোটিফিকেশন সেটিংস", "Telegram notification settings")}</b>\n${T(lang, "যে ওয়াক্তের বার্তা চান, সেটিতে চাপ দিন। ওয়েবসাইটেও একই সেটিংস দেখাবে।", "Tap a prayer to switch it. The website shows the same settings.")}${loc}`;
}

export async function handleUpdate(update, deps) {
  const t0 = Date.now();
  const msg = update?.message || update?.edited_message || null;
  const cb = update?.callback_query || null;
  const member = update?.my_chat_member || null;
  const from = msg?.from || cb?.from || member?.from || null;
  const kind = msg ? "message" : cb ? "callback_query" : member ? "my_chat_member" : "other";
  const parsed = msg?.text ? parseCommand(msg.text, deps.botUsername) : null;
  const command = parsed?.cmd || (cb ? `cb:${String(cb.data || "").split(":")[0]}` : null);
  const reg = await deps.store.registerUpdate(update?.update_id, from?.id ?? null, kind, command);
  if (!reg?.fresh) return { status: "duplicate" };
  if (reg.rate_limited) return { status: "rate_limited" };
  let status = "handled", error = null;
  try {
    // Only private chats: prayer reminders are personal.
    const chat = msg?.chat || cb?.message?.chat || member?.chat;
    if (chat && chat.type !== "private") status = "ignored";
    else if (member) await onMember(member, deps);
    else if (cb) await onCallback(cb, deps);
    else if (msg) status = await onMessage(msg, parsed, deps);
    else status = "ignored";
  } catch (e) {
    status = "error"; error = String(e?.message || e).slice(0, 300);
  }
  await deps.store.finishUpdate(update?.update_id, status, error, Date.now() - t0);
  return { status, command, error };
}

async function onMember(member, deps) {
  const st = member?.new_chat_member?.status;
  if (st === "kicked") await deps.store.setBlocked(member.from.id, true);
  else if (st === "member") await deps.store.setBlocked(member.from.id, false);
}

async function context(deps, tgUserId) {
  const ctx = (await deps.store.accountByTg(tgUserId)) || {};
  const location = ctx.location || deps.defaultLocation;
  return { account: ctx.account || null, prefs: ctx.prefs || null, location, calc: ctx.calc || {}, lang: lang2(ctx.prefs?.language) };
}

function langFor(ctx, from) {
  if (ctx.prefs?.language) return lang2(ctx.prefs.language);
  return String(from?.language_code || "").startsWith("en") ? "en" : "bn";
}

async function send(deps, chatId, text, extra = {}) {
  return deps.api("sendMessage", { chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true, ...extra });
}

function dayInfo(deps, location, calc = {}) {
  const tz = location?.timezone || "Asia/Dhaka";
  const now = deps.now();
  const date = zonedDateString(now, tz);
  return { tz, now, date, times: deps.times(location, date, calc), tomorrow: deps.times(location, addDays(date, 1), calc) };
}

async function onMessage(msg, parsed, deps) {
  const chatId = msg.chat.id;
  const ctx = await context(deps, msg.from.id);
  const lang = langFor(ctx, msg.from);
  const s = normalizeTgSettings(deps.settings);
  if (!parsed) {
    await send(deps, chatId, T(lang, "বুঝতে পারিনি। নিচের বোতামগুলো ব্যবহার করুন বা /help লিখুন।", "Sorry, I did not understand. Use the buttons below or send /help."), { reply_markup: mainKeyboard(lang) });
    return "handled";
  }
  const { cmd, arg } = parsed;
  switch (cmd) {
    case "start": {
      if (arg && isLinkToken(arg)) {
        const r = await deps.store.consumeLink(await deps.hash(arg), msg.from.id, chatId, msg.from.username || null, msg.from.first_name || null, lang);
        if (r?.ok) {
          await send(deps, chatId, `✅ <b>${T(lang, "আপনার অ্যাকাউন্ট যুক্ত হয়েছে", "Your account is linked")}</b>\n\n${esc(T(lang, s.welcome_bn, s.welcome_en))}\n\n${T(lang, "এখন থেকে পাঁচ ওয়াক্ত নামাজের সময় এখানে বার্তা আসবে। কোন ওয়াক্ত পাবেন তা /settings থেকে বদলাতে পারবেন।", "From now on you will get a message here at each of the five prayers. Change which ones with /settings.")}`, { reply_markup: mainKeyboard(lang) });
          return "handled";
        }
        const why = {
          expired: T(lang, "লিংকটির মেয়াদ শেষ (১৫ মিনিট)।", "This link has expired (15 minutes)."),
          used: T(lang, "লিংকটি আগেই ব্যবহার করা হয়েছে।", "This link was already used."),
          linked_other: T(lang, "এই Telegram অ্যাকাউন্ট অন্য একটি ওয়েবসাইট অ্যাকাউন্টের সঙ্গে যুক্ত। আগে সেখান থেকে বিচ্ছিন্ন করুন।", "This Telegram account is linked to another website account. Disconnect it there first."),
        }[r?.error] || T(lang, "লিংকটি সঠিক নয়।", "This link is not valid.");
        await send(deps, chatId, `⚠️ ${why}\n${T(lang, "ওয়েবসাইট থেকে নতুন লিংক নিন।", "Get a new link from the website.")}`, { reply_markup: connectButton(deps.siteUrl, lang) });
        return "handled";
      }
      const welcome = esc(T(lang, s.welcome_bn, s.welcome_en));
      if (ctx.account) {
        await send(deps, chatId, `${welcome}\n\n${T(lang, "আপনার অ্যাকাউন্ট যুক্ত আছে। নিচের বোতাম থেকে নামাজের সময় দেখুন।", "Your account is linked. Use the buttons below for prayer times.")}`, { reply_markup: mainKeyboard(lang) });
      } else {
        await send(deps, chatId, `${welcome}\n\n${T(lang, "নামাজের সময় দেখতে নিচের বোতাম ব্যবহার করুন। প্রতি ওয়াক্তে বার্তা পেতে ওয়েবসাইটের অ্যাকাউন্ট যুক্ত করুন।", "Use the buttons below for prayer times. Link your website account to get a message at every prayer.")}`, { reply_markup: mainKeyboard(lang) });
        const kb = connectButton(deps.siteUrl, lang);
        if (kb) await send(deps, chatId, T(lang, "অ্যাকাউন্ট যুক্ত করতে:", "To link your account:"), { reply_markup: kb });
      }
      return "handled";
    }
    case "help":
      await send(deps, chatId, helpMessage(lang), { reply_markup: mainKeyboard(lang) });
      return "handled";
    case "about":
      await send(deps, chatId, T(lang,
        "<b>আল আহসান নামাজ</b>\nআল আহসান ফাউন্ডেশনের নামাজ পোর্টালের অফিশিয়াল Telegram বট। ওয়েবসাইটের একই সময়-হিসাব ও আপনার জেলার ভিত্তিতে নামাজের সময় ও রিমাইন্ডার দেয়।",
        "<b>Al Ahsan Namaz</b>\nThe official Telegram bot of the Al Ahsan Foundation prayer portal. It uses the website's calculation and your district for prayer times and reminders.") + (deps.siteUrl ? `\n\n${esc(deps.siteUrl)}/namaz` : ""));
      return "handled";
    case "namaz": case "today": case "fajr": {
      const d = dayInfo(deps, ctx.location, ctx.calc);
      const args = { ...d, lang, location: ctx.location, hijriOffset: Number(ctx.calc?.hijri_offset_days || 0) };
      const text = cmd === "namaz" ? namazMessage(args) : cmd === "today" ? timetableMessage(args) : fajrMessage(args);
      const note = ctx.account || ctx.location !== deps.defaultLocation ? "" : `\n\n<i>${T(lang, "এটি ডিফল্ট এলাকার সময়। নিজের জেলার সময় পেতে /connect করে অ্যাকাউন্ট যুক্ত করুন।", "These are default-area times. Link your account (/connect) for your own district.")}</i>`;
      await send(deps, chatId, text + note, { reply_markup: mainKeyboard(lang) });
      return "handled";
    }
    case "settings":
      await send(deps, chatId, settingsText(ctx, lang), { reply_markup: ctx.account ? settingsKeyboard(ctx.prefs, lang) : connectButton(deps.siteUrl, lang) });
      return "handled";
    case "location":
      if (!ctx.account) { await send(deps, chatId, T(lang, "জেলা বদলাতে আগে অ্যাকাউন্ট যুক্ত করুন।", "Link your account first to change district."), { reply_markup: connectButton(deps.siteUrl, lang) }); return "handled"; }
      await send(deps, chatId, T(lang, "📍 আপনার বিভাগ বেছে নিন:", "📍 Choose your division:"), { reply_markup: divisionKeyboard(lang) });
      return "handled";
    case "language":
      if (!ctx.account) { await send(deps, chatId, "🌐 বাংলা / English", { reply_markup: connectButton(deps.siteUrl, lang) }); return "handled"; }
      await send(deps, chatId, "🌐 বাংলা / English", { reply_markup: { inline_keyboard: [[{ text: "বাংলা", callback_data: "l:bn" }, { text: "English", callback_data: "l:en" }]] } });
      return "handled";
    case "connect":
      if (ctx.account) await send(deps, chatId, T(lang, "✅ আপনার অ্যাকাউন্ট যুক্ত আছে। বিচ্ছিন্ন করতে ওয়েবসাইটের রিমাইন্ডার পেজে যান।", "✅ Your account is linked. To disconnect, open the Reminders page on the website."));
      else await send(deps, chatId, T(lang, "ওয়েবসাইটে লগইন করে রিমাইন্ডার পেজে \"Telegram যুক্ত করুন\" চাপুন। সেখান থেকে এই বটে ফিরে আসবেন।", "Sign in on the website, open Reminders and tap \"Connect Telegram\". It brings you back here."), { reply_markup: connectButton(deps.siteUrl, lang) });
      return "handled";
    case "stop":
      if (!ctx.account) { await send(deps, chatId, T(lang, "এই চ্যাট কোনো অ্যাকাউন্টের সঙ্গে যুক্ত নয়, তাই কোনো নোটিফিকেশন যায় না।", "This chat is not linked to an account, so no notifications are sent.")); return "handled"; }
      await deps.store.updatePrefs(ctx.account.user_id, { enabled: false });
      await send(deps, chatId, T(lang, "🔕 সব Telegram নোটিফিকেশন বন্ধ করা হলো। আবার চালু করতে নিচে চাপুন।", "🔕 All Telegram notifications are off. Tap below to turn them on again."), { reply_markup: { inline_keyboard: [[{ text: T(lang, "🔔 আবার চালু করুন", "🔔 Turn on again"), callback_data: "p:all1" }]] } });
      return "handled";
    default:
      await send(deps, chatId, T(lang, "এই কমান্ডটি নেই। /help দেখুন।", "Unknown command. See /help."), { reply_markup: mainKeyboard(lang) });
      return "handled";
  }
}

async function onCallback(cb, deps) {
  const data = String(cb.data || "");
  const chatId = cb.message?.chat?.id;
  const messageId = cb.message?.message_id;
  const ctx = await context(deps, cb.from.id);
  const lang = langFor(ctx, cb.from);
  const answer = (text) => deps.api("answerCallbackQuery", { callback_query_id: cb.id, ...(text ? { text } : {}) });
  if (!ctx.account) { await answer(T(lang, "আগে অ্যাকাউন্ট যুক্ত করুন: /connect", "Link your account first: /connect")); return; }
  const edit = (text, markup) => deps.api("editMessageText", { chat_id: chatId, message_id: messageId, text, parse_mode: "HTML", reply_markup: markup });

  const patch = prefPatch(data, ctx.prefs);
  if (patch) {
    const prefs = await deps.store.updatePrefs(ctx.account.user_id, patch);
    const l2 = lang2(prefs?.language || lang);
    await answer(T(l2, "সংরক্ষণ হয়েছে", "Saved"));
    if (data === "p:all1" && cb.message?.text && !String(cb.message.text).includes("⚙️")) {
      await edit(T(l2, "🔔 Telegram নোটিফিকেশন আবার চালু হয়েছে।", "🔔 Telegram notifications are on again."), undefined);
    } else {
      await edit(settingsText({ ...ctx, prefs }, l2), settingsKeyboard(prefs, l2));
    }
    if (patch.language) await send(deps, chatId, T(l2, "ভাষা বাংলা করা হলো।", "Language set to English."), { reply_markup: mainKeyboard(l2) });
    return;
  }
  if (data === "loc") { await answer(); await edit(T(lang, "📍 আপনার বিভাগ বেছে নিন:", "📍 Choose your division:"), divisionKeyboard(lang)); return; }
  const dv = data.match(/^dv:(\d+)$/);
  if (dv) { await answer(); await edit(T(lang, "📍 আপনার জেলা বেছে নিন:", "📍 Choose your district:"), districtKeyboard(dv[1], lang)); return; }
  const ds = data.match(/^ds:(\d+)$/);
  if (ds) {
    const d = districtByIndex(ds[1]);
    const loc = d && districtLocation(d.name);
    if (!loc) { await answer(T(lang, "জেলা পাওয়া যায়নি", "District not found")); return; }
    await deps.store.setLocation(ctx.account.user_id, loc);
    await answer(T(lang, "জেলা সংরক্ষণ হয়েছে", "District saved"));
    const day = dayInfo(deps, loc, ctx.calc);
    const L = PRAYER_LABELS[lang];
    await edit(`✅ ${T(lang, "এলাকা", "Location")}: <b>${esc(lang === "en" ? d.name : d.bn)}</b>\n${T(lang, "আজকের ফজর", "Today's Fajr")} (${L.fajr}): ${esc(new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "bn-BD", { timeZone: day.tz, hour: "numeric", minute: "2-digit", hour12: true }).format(day.times.fajr))}\n${T(lang, "ওয়েবসাইটেও এই জেলা দেখাবে। নতুন সময়ের বার্তা কয়েক মিনিটের মধ্যে নির্ধারিত হবে।", "The website shows this district too. Reminders for the new times are planned within minutes.")}`, undefined);
    return;
  }
  await answer();
}
