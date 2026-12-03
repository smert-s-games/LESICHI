(function () {
  "use strict";
  const rules = new Intl.PluralRules("ru");
  const forms = { one: "встреча", few: "встречи", many: "встреч", other: "встреч" };
  window.LesichiPackageLabel = count => count + " " + forms[rules.select(count)];
})();
