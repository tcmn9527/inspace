/* 点别处就该失焦。
 *
 * 画布上按下指针会 preventDefault（拖块、框选都不想带出浏览器的选区），
 * 而「按下即失焦」也是浏览器的默认动作之一，被一起掐掉了：
 * 提示词框明明点走了，却还挂着 :focus 的高亮和光标，看着像那一下没生效。
 * 各面板又在 pointerdown 里 stopPropagation 挡掉冒泡，画布那边根本收不到，
 * 所以控件自己也得补一次。这里放的是这几处共用的那一小段判断。
 */

const FIELD = "textarea, input, select, [contenteditable=''], [contenteditable='true']";

/* 把还开着的输入框收掉；按的就是它自己（选字、挪光标）时不动。
   target 是这一次按下的元素，传 null 表示「按在空白处」。 */
export function blurFieldOutside(target) {
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) return;
  if (typeof el.matches !== "function") return;
  if (!el.matches(FIELD)) return;
  if (target && el.contains(target)) return;
  el.blur();
}