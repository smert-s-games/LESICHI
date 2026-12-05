(function () {
  "use strict";

  const costFields = [
    ["speaker_byn", "Оплата спикера"],
    ["fees_byn", "Комиссии за оплату"],
    ["other_byn", "Другие расходы"]
  ];
  const formatMoney = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = value => value == null ? "—" : formatMoney.format(value) + " BYN";

  function render(details, db) {
    const body = details.querySelector("[data-finance-report]");
    body.innerHTML =
      '<p class="muted" role="status"></p><p class="muted" data-finance-note hidden></p>' +
      '<dl class="crm-totals" data-finance-totals hidden></dl>' +
      '<form class="session-form" hidden>' + costFields.map(([name, label]) =>
        '<label>' + label + ', BYN<input type="number" name="' + name +
        '" min="0" max="99999999.99" step="0.01" inputmode="decimal"></label>'
      ).join("") + '<div class="session-form-actions"><button type="submit" class="btn primary">Сохранить расходы</button></div>' +
      '<p class="muted">Укажи долю комиссий за оплату, относящуюся к встрече. Оставь поле пустым, если сумма неизвестна, или введи 0, если расхода не было.</p></form>' +
      '<section data-finance-threshold hidden><h3>Сколько платных мест нужно</h3>' +
      '<p class="muted">Расчёт по действующим тарифам без скидок и по расходам, указанным выше.</p>' +
      '<table><thead><tr><th scope="col">Тариф</th><th scope="col">Цена места</th><th scope="col">Порог</th></tr></thead><tbody></tbody></table></section>';

    const status = body.querySelector('[role="status"]');
    const note = body.querySelector("[data-finance-note]");
    const totals = body.querySelector("[data-finance-totals]");
    const form = body.querySelector("form");
    const button = form.querySelector("button");
    const threshold = body.querySelector("[data-finance-threshold]");
    const tariffBody = threshold.querySelector("tbody");
    let revision;
    let busy = false;

    function show(report) {
      revision = report.revision;
      const state = {
        planned: "Предварительная выручка по действующим записям.",
        cancelled: "Встреча отменена. Выручка равна нулю, учитываются понесённые расходы."
      };
      const notes = [state[report.state]];
      if (report.unmarked_seats > 0) notes.push("Расчёт предварительный. Записей без отметки о посещении: " + report.unmarked_seats + ".");
      if (report.unverified_seats > 0) notes.push("Без подтверждённой оплаты: " + report.unverified_seats + ". Эти места исключены из выручки.");
      if (report.total_expenses_byn == null) notes.push("Маржа и порог появятся после заполнения всех расходов.");
      note.textContent = notes.filter(Boolean).join(" ");
      note.hidden = !note.textContent;

      const facts = [
        ["Выручка", money(report.revenue_byn)],
        ["Расходы", money(report.total_expenses_byn)],
        ["Маржа в BYN", money(report.margin_byn)],
        ["Платные места", report.paid_seats],
        ["Места без оплаты", report.credit_seats],
        ["Места с возвратом", report.refunded_seats + " · " + money(report.refunded_byn)],
        ["Скидки по платным местам", money(report.discount_byn)]
      ];
      totals.replaceChildren(...facts.map(([label, value]) => {
        const group = document.createElement("div");
        const name = document.createElement("dt");
        const data = document.createElement("dd");
        name.textContent = label;
        data.textContent = value;
        group.append(name, data);
        return group;
      }));

      for (const [field] of costFields) form.elements.namedItem(field).value = report[field] ?? "";
      tariffBody.replaceChildren();
      for (const plan of report.tariffs) {
        const row = tariffBody.insertRow();
        const title = document.createElement("th");
        title.scope = "row";
        title.textContent = plan.title;
        row.append(title);
        row.insertCell().textContent = money(plan.seat_price_byn);
        row.insertCell().textContent = plan.break_even_seats == null ? "—" :
          plan.break_even_seats + (plan.break_even_seats > report.capacity ? " при " + report.capacity + " местах" : "");
      }
      threshold.hidden = report.state === "cancelled" || !report.tariffs.length;
      totals.hidden = form.hidden = false;
    }

    async function request(method, args, saving) {
      if (busy) return;
      busy = true;
      button.disabled = true;
      status.textContent = saving ? "Сохраняем расходы…" : "Загружаем расчёт…";
      try {
        const { data, error } = await db.rpc(method, { p_session_id: details.dataset.sessionFinance, ...args });
        if (error || !data) throw error || new Error();
        show(data);
        status.textContent = saving ? "Расходы сохранены." : "";
      } catch (error) {
        if (error.code === "PGRST202" || error.code === "42883") {
          status.textContent = "Расчёт станет доступен после обновления базы.";
        } else if (error.code === "40001") {
          status.textContent = "Расходы уже изменились. Закрой и открой расчёт, чтобы загрузить новые значения.";
        } else {
          status.textContent = saving ? "Не удалось сохранить расходы." : "Не удалось загрузить расчёт.";
        }
      } finally {
        button.disabled = false;
        busy = false;
      }
    }

    let wasOpen = false;
    function loadOnOpen() {
      const opened = details.open && !wasOpen;
      wasOpen = details.open;
      if (opened && !busy) {
        totals.hidden = form.hidden = threshold.hidden = note.hidden = true;
        request("admin_session_finance", {}, false);
      }
    }
    details.addEventListener("toggle", loadOnOpen);
    loadOnOpen();
    form.addEventListener("submit", event => {
      event.preventDefault();
      const args = { p_revision: revision };
      for (const [field] of costFields) {
        const value = form.elements.namedItem(field).value;
        args["p_" + field] = value === "" ? null : Number(value);
      }
      request("admin_save_session_expenses", args, true);
    });
  }

  window.LesichiSessionFinance = { render };
})();
