(function () {
  "use strict";

  var paymentLabels = { pending: "Ожидает оплаты", paid: "Оплачено", failed: "Не прошло", refunded: "Возвращено" };

  function create({ sb, workspace, esc, crmDate, done, msg }) {
    function paymentStatusControl(payment) {
      var actions = {
        pending: '<option value="paid">Подтвердить оплату</option><option value="failed">Отметить как не прошедшую</option>',
        paid: '<option value="refunded">Отметить возврат</option><option value="correct-failed">Исправить ошибочное подтверждение</option>',
        failed: '<option value="correct-paid">Исправить статус на «Оплачено»</option>',
        refunded: '<option value="correct-paid">Исправить ошибочный возврат</option>'
      };
      return '<select aria-label="Статус оплаты" data-payment-status="' + esc(payment.status) + '" data-payment-id="' +
        esc(payment.id) + '"><option value="">' + esc(paymentLabels[payment.status]) + '</option>' +
        (actions[payment.status] || '') + '</select>';
    }

    function bindPaymentStatus(select, histories) {
      select.onchange = async function () {
        var action = select.value;
        if (!action) return;
        select.disabled = true;
        try {
          var correction = action.startsWith("correct-");
          var status = correction ? action.slice("correct-".length) : action;
          var reason = correction || status === "refunded"
            ? window.prompt("Укажи причину изменения статуса оплаты") : paymentLabels[status];
          if (reason === null) return;
          if (!reason.trim() || reason.trim().length > 500) throw new Error("Укажи причину длиной до 500 символов.");
          var params = {
            p_payment_id: select.dataset.paymentId,
            p_expected_status: select.dataset.paymentStatus,
            p_status: status,
            p_correction: correction,
            p_reason: reason.trim()
          };
          var result = await sb.rpc("admin_change_payment_status", params);
          if (result.error?.code === "PGRST202") {
            // GitHub Pages can pick up this frontend before Supabase receives the migration.
            if (correction) throw new Error("Исправление оплаты станет доступно после обновления базы.");
            result = await sb.from("payments").update({ status: status })
              .eq("id", params.p_payment_id).eq("status", params.p_expected_status).select("id").single();
          }
          if (result.error?.code === "LSP01") {
            var balance = window.prompt("Сверь историю заказа и укажи остаток занятий, который надо восстановить.");
            if (balance === null) return;
            if (!/^\d+$/.test(balance.trim()) || Number(balance) > 2147483647) {
              throw new Error("Укажи остаток целым числом от нуля.");
            }
            result = await sb.rpc("admin_change_payment_status", { ...params, p_legacy_sessions_left: Number(balance) });
          }
          if (result.error) throw result.error;
          select.options[0].textContent = paymentLabels[status];
          select.dataset.paymentStatus = status;
          select.length = 1;
          await done(result, select, histories);
        } catch (error) {
          msg(error.message || "Статус оплаты не сохранился.", true);
        } finally {
          select.value = "";
          select.disabled = false;
        }
      };
    }

    async function render(panel, filterPending) {
      var paymentQuery = sb.from("payments").select("id,amount_byn,sessions_count,status,created_at,promo_code,promo_discount_percent,profiles(email),packages(title)").order("created_at", { ascending: false });
      if (filterPending) paymentQuery = paymentQuery.eq("status", "pending");
      var pay = await paymentQuery;
      if (pay.error) throw pay.error;
      panel.innerHTML = '<div class="admin-view-actions">' +
        workspace.button("Все оплаты", workspace.href("payments"), filterPending ? "" : "is-selected") +
        workspace.button("Ожидают подтверждения", workspace.href("payments", { status: "pending" }), filterPending ? "is-selected" : "") +
        '</div>' + (!pay.data?.length ? '<div class="card"><p class="muted">Оплат в этом списке нет.</p></div>' :
        "<div class='card'><table><tr><th>Кто</th><th>Пакет</th><th>Встреч</th><th>Сумма</th><th>Промокод</th><th>Статус</th><th>Дата заказа</th></tr>" +
        (pay.data || []).map(function (r) {
          return "<tr><td>" + esc(r.profiles?.email) + "</td><td>" + esc(r.packages?.title) + "</td><td>" + esc(r.sessions_count ?? "—") +
            "</td><td>" + esc(r.amount_byn) + " BYN</td><td>" +
            (r.promo_code ? esc(r.promo_code + " · −" + r.promo_discount_percent + "%") : "—") +
            "</td><td>" + paymentStatusControl(r) + "</td><td>" + esc(crmDate(r.created_at)) + "</td></tr>";
        }).join("") + "</table></div>");
      panel.querySelectorAll("[data-payment-status]").forEach(function (select) {
        bindPaymentStatus(select);
      });
    }

    return { render, paymentStatusControl, bindPaymentStatus };
  }

  window.LesichiAdminPayments = { create, labels: paymentLabels };
})();
