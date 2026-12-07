(function () {
  "use strict";

  async function render(panel, sb, esc, onSaved) {
    const result = await sb.rpc("admin_list_purchase_promos");
    if (result.error) throw result.error;
    function editor(promo) {
      const creating = !promo;
      const title = creating ? "Новый промокод" : "Промокод " + promo.code;
      return '<form class="card promo-admin" data-promo-id="' + esc(promo?.id || "") + '">' +
        '<h3>' + esc(title) + '</h3>' +
        (promo?.uses == null ? "" : '<p class="muted">Занято применений ' + esc(promo.uses) +
          (promo.max_uses == null ? "" : " из " + esc(promo.max_uses)) + '</p>') + '<div class="rowform">' +
        '<label>Код<input name="code" value="' + esc(promo?.code || "") +
        '" required minlength="3" maxlength="32" autocomplete="off" autocapitalize="characters" spellcheck="false"></label>' +
        '<label>Скидка, %<input name="percent" type="number" min="1" max="99" step="1" value="' +
        esc(promo?.discount_percent ?? "") + '" required></label>' +
        '<label>Действует по (Минск)<input name="valid_through" type="date" value="' + esc(promo?.valid_through || "") + '"></label>' +
        '<label>Общий лимит<input name="max_uses" type="number" min="1" max="2147483647" step="1" placeholder="Без лимита" value="' +
        esc(promo?.max_uses ?? "") + '"></label>' +
        '<button class="btn primary" type="submit">' + (creating ? "Добавить промокод" : "Сохранить") + '</button>' +
        '</div><p class="muted" role="status"></p></form>';
    }
    panel.innerHTML = '<div class="stack"><p class="muted">Пустые поля оставляют срок и лимит без ограничений. Заказ в ожидании оплаты занимает одно применение.</p>' + editor(null) +
      (result.data.length ? result.data.map(editor).join("") : '<p class="muted">Промокодов пока нет.</p>') + '</div>';
    panel.querySelectorAll("form[data-promo-id]").forEach(form => {
      form.onsubmit = async event => {
        event.preventDefault();
        const code = form.elements.code.value.trim().toUpperCase();
        const percent = form.elements.percent.valueAsNumber;
        const validThrough = form.elements.valid_through.value || null;
        const maxUses = form.elements.max_uses.value ? form.elements.max_uses.valueAsNumber : null;
        const button = form.querySelector('button[type="submit"]');
        const status = form.querySelector('[role="status"]');
        if (button.disabled) return;
        if (!/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(code) || !Number.isInteger(percent) || percent < 1 || percent > 99) {
          status.textContent = "Укажи код из 3–32 латинских символов и скидку от 1 до 99.";
          return;
        }
        button.disabled = true;
        status.textContent = "Сохраняем…";
        try {
          const args = { p_id: form.dataset.promoId || null, p_code: code, p_percent: percent };
          let saved = await sb.rpc("admin_save_purchase_promo", {
            ...args, p_valid_through: validThrough, p_max_uses: maxUses
          });
          if (saved.error?.code === "PGRST202") {
            if (validThrough || maxUses !== null) throw new Error("Срок и лимит будут доступны после обновления базы.");
            saved = await sb.rpc("admin_save_purchase_promo", args);
          }
          if (saved.error) throw saved.error;
          if (form.isConnected) await onSaved(code);
        } catch (error) {
          status.textContent = error?.code === "23505" ? "Этот код уже существует." :
            error?.message?.startsWith("Лимит должен") || error?.message?.startsWith("Срок и лимит")
              ? error.message : "Не удалось сохранить промокод.";
        } finally { button.disabled = false; }
      };
    });
  }

  window.LesichiAdminPromos = { render };
})();
