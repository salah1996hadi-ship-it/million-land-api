
// Cloudflare Worker - Million Land Form
// Keep all secrets private.

const FORM_ORIGIN = "https://salah1996hadi-ship-it.github.io";

// -----------------------------
// JSON RESPONSE
// -----------------------------

function json(data, status = 200, origin = FORM_ORIGIN) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Vary": "Origin"
    }
  });
}

// -----------------------------
// RANDOM TOKEN
// -----------------------------

function random(n) {
  return [...crypto.getRandomValues(new Uint8Array(n))]
    .map(x => x.toString(16).padStart(2, "0"))
    .join("");
}

// -----------------------------
// TELEGRAM API
// -----------------------------

async function tg(env, method, body) {
  if (!env.BOT_TOKEN) {
    throw new Error("BOT_TOKEN missing");
  }

  const response = await fetch(
    `https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body)
    }
  );

  const result = await response.json();

  if (!result.ok) {
    throw new Error(result.description || "Telegram error");
  }

  return result.result;
}

// -----------------------------
// KV DATABASE
// -----------------------------

async function getReq(env, id) {
  return await env.REQUESTS.get(id, "json");
}

async function putReq(env, item) {
  await env.REQUESTS.put(
    item.id,
    JSON.stringify(item),
    {
      expirationTtl: 2592000
    }
  );
}

// -----------------------------
// SAFE TEXT
// -----------------------------

function safe(value) {
  return String(value || "").replace(/[<>&]/g, c => ({
    "<": "&lt;",
    ">": "&gt;",
    "&": "&amp;"
  }[c]));
}

// -----------------------------
// SEND NEW REQUEST TO ADMIN
// -----------------------------

async function notifyAdmin(env, item) {
  const message =
    `طلب خدمة خاصة جديد\n` +
    `رقم الطلب: ${item.id}\n` +
    `الاسم: ${safe(item.name)}\n` +
    `المواليد: ${safe(item.birth)}\n` +
    `الهاتف: ${safe(item.phone)}\n` +
    `المحافظة: ${safe(item.province)}\n` +
    `العنوان: ${safe(item.address)}\n` +
    `ملاحظات: ${safe(item.details || "لا يوجد")}\n` +
    `أجور الخدمة: 15000 د.ع — ليست رسماً حكومياً\n` +
    `حالة الدفع: لم يصل إثبات بعد`;

  const buttons = {
    inline_keyboard: [[
      {
        text: "موافقة على استلام الخدمة",
        callback_data: `${item.id}|approve`
      },
      {
        text: "رفض الطلب",
        callback_data: `${item.id}|reject`
      }
    ]]
  };

  await tg(env, "sendMessage", {
    chat_id: env.ADMIN_CHAT_ID,
    text: message,
    reply_markup: buttons
  });
}

// -----------------------------
// TELEGRAM WEBHOOK
// -----------------------------

async function handleTelegramUpdate(request, env) {
  const suppliedSecret = request.headers.get(
    "X-Telegram-Bot-Api-Secret-Token"
  );

  if (
    !env.TELEGRAM_WEBHOOK_SECRET ||
    suppliedSecret !== env.TELEGRAM_WEBHOOK_SECRET
  ) {
    return json({ error: "Unauthorized" }, 401, "*");
  }

  const update = await request.json();

  // START COMMAND
  if (update.message?.text?.trim() === "/start") {
    const chatId = update.message.chat.id;

    const isAdmin =
      String(chatId) === String(env.ADMIN_CHAT_ID);

    await tg(env, "sendMessage", {
      chat_id: chatId,
      text: isAdmin
        ? "أهلاً بك. تم تشغيل بوت إدارة الطلبات."
        : "أهلاً بك. هذا بوت إشعارات لخدمة إلكترونية خاصة."
    });

    return json({ ok: true });
  }

  // ADMIN BUTTONS
  if (update.callback_query) {
    const query = update.callback_query;

    const [id, action] = String(query.data || "").split("|");

    if (
      String(query.from?.id) !== String(env.ADMIN_CHAT_ID) ||
      String(query.message?.chat?.id) !== String(env.ADMIN_CHAT_ID)
    ) {
      await tg(env, "answerCallbackQuery", {
        callback_query_id: query.id,
        text: "غير مخوّل"
      });

      return json({ ok: true });
    }

    const item = await getReq(env, id);

    if (
      !item ||
      !["approve", "reject"].includes(action)
    ) {
      await tg(env, "answerCallbackQuery", {
        callback_query_id: query.id,
        text: "الطلب غير موجود"
      });

      return json({ ok: true });
    }

    if (item.status !== "payment_received") {
      await tg(env, "answerCallbackQuery", {
        callback_query_id: query.id,
        text: "لم يصل إثبات الدفع بعد"
      });

      return json({ ok: true });
    }

    item.status =
      action === "approve" ? "approved" : "rejected";

    item.reviewedAt = new Date().toISOString();

    await putReq(env, item);

    await tg(env, "answerCallbackQuery", {
      callback_query_id: query.id,
      text: action === "approve"
        ? "تمت الموافقة"
        : "تم الرفض"
    });

    await tg(env, "editMessageReplyMarkup", {
      chat_id: query.message.chat.id,
      message_id: query.message.message_id,
      reply_markup: {
        inline_keyboard: []
      }
    });

    await tg(env, "sendMessage", {
      chat_id: env.ADMIN_CHAT_ID,
      text: `تم تحديث الطلب ${id}: ${item.status}`
    });
  }

  return json({ ok: true });
}

// -----------------------------
// MAIN WORKER
// -----------------------------

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin") || "";

    // ---------------------------
    // CORS OPTIONS
    // ---------------------------

    if (request.method === "OPTIONS") {
      if (origin !== FORM_ORIGIN) {
        return new Response(null, { status: 403 });
      }

      return new Response(null, {
        headers: {
          "Access-Control-Allow-Origin": FORM_ORIGIN,
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Allow-Methods": "GET,POST,OPTIONS"
        }
      });
    }

    // ---------------------------
    // ADMIN SETUP PAGE
    // ---------------------------

    if (
      url.pathname === "/admin/setup" &&
      request.method === "GET"
    ) {
      return new Response(`<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>إعداد البوت</title>
</head>
<body style="font-family:Arial;padding:25px;max-width:420px;margin:auto">
<h2>ربط بوت تلغرام</h2>
<form method="POST" action="/admin/set-webhook">
<input
name="key"
type="password"
placeholder="أدخل مفتاح الإعداد"
required
style="width:100%;padding:14px;box-sizing:border-box">
<button style="margin-top:15px;padding:14px;width:100%">
ربط البوت
</button>
</form>
</body>
</html>`, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store"
        }
      });
    }

    // ---------------------------
    // SET TELEGRAM WEBHOOK
    // ---------------------------

    if (
      url.pathname === "/admin/set-webhook" &&
      request.method === "POST"
    ) {
      try {
        const form = await request.formData();
        const key = String(form.get("key") || "");

        if (
          !env.WEBHOOK_SETUP_KEY ||
          key !== env.WEBHOOK_SETUP_KEY
        ) {
          return json({
            error: "Unauthorized"
          }, 401, "*");
        }

        if (!env.TELEGRAM_WEBHOOK_SECRET) {
          return json({
            error: "TELEGRAM_WEBHOOK_SECRET is missing"
          }, 500, "*");
        }

        const result = await tg(env, "setWebhook", {
          url: `${url.origin}/telegram-webhook`,
          secret_token: env.TELEGRAM_WEBHOOK_SECRET,
          allowed_updates: [
            "message",
            "callback_query"
          ],
          drop_pending_updates: true
        });

        return json({
          ok: true,
          webhook: result,
          message: "Telegram webhook configured"
        }, 200, "*");

      } catch (error) {
        return json({
          error: "Webhook setup failed"
        }, 500, "*");
      }
    }

    // ---------------------------
    // TELEGRAM WEBHOOK
    // ---------------------------

    if (
      url.pathname === "/telegram-webhook" &&
      request.method === "POST"
    ) {
      return await handleTelegramUpdate(request, env);
    }

    // ---------------------------
    // CHECK ALLOWED ORIGIN
    // ---------------------------

    if (origin && origin !== FORM_ORIGIN) {
      return json({
        error: "Origin not allowed"
      }, 403, origin);
    }

    // ---------------------------
    // CREATE NEW REQUEST
    // ---------------------------

    if (
      url.pathname === "/api/create" &&
      request.method === "POST"
    ) {
      try {
        if (
          !env.REQUESTS ||
          !env.BOT_TOKEN ||
          !env.ADMIN_CHAT_ID
        ) {
          return json({
            error: "Server configuration incomplete"
          }, 500);
        }

        const body = await request.json();

        for (const field of [
          "name",
          "birth",
          "phone",
          "province",
          "address"
        ]) {
          if (!String(body[field] || "").trim()) {
            return json({
              error: "يرجى إكمال الحقول المطلوبة"
            }, 400);
          }
        }

        if (!body.consent) {
          return json({
            error: "الموافقة على استخدام البيانات مطلوبة"
          }, 400);
        }

        const id =
          "MLF-" +
          Date.now().toString(36).toUpperCase() +
          "-" +
          random(3).toUpperCase();

        const accessToken = random(24);

        const item = {
          id,
          accessToken,

          name: String(body.name).slice(0, 90),
          birth: String(body.birth).slice(0, 10),
          phone: String(body.phone).slice(0, 18),
          province: String(body.province).slice(0, 40),
          address: String(body.address).slice(0, 140),
          details: String(body.details || "").slice(0, 500),

          status: "created",
          createdAt: new Date().toISOString()
        };

        await putReq(env, item);
        await notifyAdmin(env, item);

        return json({
          requestId: id,
          accessToken
        });

      } catch (error) {
        return json({
          error: "تعذر إنشاء الطلب أو إشعار الإدارة"
        }, 500);
      }
    }

    // ---------------------------
    // RECEIVE PAYMENT RECEIPT
    // ---------------------------

    if (
      url.pathname === "/api/payment" &&
      request.method === "POST"
    ) {
      try {
        if (!env.BOT_TOKEN || !env.ADMIN_CHAT_ID) {
          return json({
            error: "Server configuration incomplete"
          }, 500);
        }

        const form = await request.formData();

        const id = String(form.get("requestId") || "");
        const token = String(form.get("accessToken") || "");
        const file = form.get("proof");

        const item = await getReq(env, id);

        if (!item || item.accessToken !== token) {
          return json({
            error: "بيانات المتابعة غير صحيحة"
          }, 403);
        }

        if (item.status !== "created") {
          return json({
            error: "تم استلام إثبات الدفع أو تمت مراجعة الطلب مسبقاً"
          }, 400);
        }

        if (
          !(file instanceof File) ||
          file.size > 4 * 1024 * 1024 ||
          ![
            "image/jpeg",
            "image/png",
            "image/webp"
          ].includes(file.type)
        ) {
          return json({
            error: "صورة الإيصال غير صالحة أو أكبر من 4MB"
          }, 400);
        }

        const telegramForm = new FormData();

        telegramForm.append(
          "chat_id",
          env.ADMIN_CHAT_ID
        );

        telegramForm.append(
          "photo",
          file,
          file.name || "receipt.jpg"
        );

        telegramForm.append(
          "caption",
          `إثبات دفع لمراجعة يدوية — الطلب ${id}\n` +
          `ملاحظة: ${String(form.get("paymentNote") || "").slice(0, 160)}\n` +
          `لا تعتبر الصورة إثباتاً نهائياً حتى التحقق منها.`
        );

        const response = await fetch(
          `https://api.telegram.org/bot${env.BOT_TOKEN}/sendPhoto`,
          {
            method: "POST",
            body: telegramForm
          }
        );

        const result = await response.json();

        if (!result.ok) {
          throw new Error("Telegram upload failed");
        }

        item.status = "payment_received";
        item.paymentReceivedAt = new Date().toISOString();

        await putReq(env, item);

        await tg(env, "sendMessage", {
          chat_id: env.ADMIN_CHAT_ID,
          text:
            `وصل إثبات دفع للطلب ${id}. ` +
            `راجع الصورة، ثم استخدم أزرار الطلب الأصلي للموافقة أو الرفض.`
        });

        return json({
          ok: true
        });

      } catch (error) {
        return json({
          error: "تعذر إرسال إثبات الدفع. حاول لاحقاً."
        }, 500);
      }
    }

    // ---------------------------
    // CHECK REQUEST STATUS
    // ---------------------------

    if (
      url.pathname === "/api/status" &&
      request.method === "GET"
    ) {
      try {
        const id = url.searchParams.get("id") || "";
        const token = url.searchParams.get("token") || "";

        const item = await getReq(env, id);

        if (!item || item.accessToken !== token) {
          return json({
            error: "الطلب غير موجود أو رابط المتابعة غير صحيح"
          }, 404);
        }

        return json({
          status: item.status,
          createdAt: item.createdAt
        });

      } catch (error) {
        return json({
          error: "تعذر جلب حالة الطلب"
        }, 500);
      }
    }

    // ---------------------------
    // NOT FOUND
    // ---------------------------

    return json({
      error: "Not found"
    }, 404);
  }
};
