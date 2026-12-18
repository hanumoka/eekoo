// Original vector scene. The door and both seals reflect the server's last confirmed move.
export const shapes = {
  leaf: '<path d="M7 33C1 21 8 9 33 6c1 22-8 31-22 27m-6 4L26 14m-9 10 1-8m-5 13 10-2"/>',
  moon: '<path d="M34 25A16 16 0 0 1 15 5a16 16 0 1 0 19 20Z"/>',
  star: '<path d="m20 3 5.1 11 12.1 1.4-9 8.3 2.5 12L20 29.5 9.3 35.7l2.5-12-9-8.3L15 14Z"/>',
  drop: '<path d="M20 3C17 10 8 18 8 25a12 12 0 0 0 24 0C32 18 23 10 20 3Zm-6 22q0 5 5 6"/>',
};
export function glyph(name: keyof typeof shapes) {
  return `<svg aria-hidden="true" viewBox="0 0 40 40" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="2.2">${shapes[name]}</svg>`;
}

const repeat = (n: number, draw: (i: number) => string) => Array.from({ length: n }, (_, i) => draw(i)).join('');
const stars = repeat(96, i => `<circle cx="${(37 + i * 137) % 800}" cy="${(61 + i * i * 41) % 353}" r="${i % 5 === 0 ? 1.8 : 1}"/>`);
const trees = (n: number, y: number, edges = false) => repeat(n, i => {
  const x = i * 800 / n;
  if (edges && x >= 185 && x <= 615) return '';
  return `<use href="#pine" transform="translate(${x} ${y + 13 * Math.sin(i * 1.3)}) scale(${0.34 + 0.46 * Math.sin(i * 7) ** 2 + Math.abs(x - 400) / 480})"/>`;
});
const masonry = repeat(13, i => `<path transform="rotate(${(i - 6) * 180 / 13} 400 300)" d="M382 144L386 178H414L418 144Z" fill="${i % 2 ? '#373840' : '#24252d'}" stroke="#b0afbe" stroke-opacity=".45"/>`);
const tower = `<path d="M244 300h45v166h-45zM238 295h57v14h-57zM238 454h57v14h-57z" fill="#24252d" stroke="#b0afbe" stroke-opacity=".7"/>
  <path d="M258 311v143m16-143v143M245 356h44m-44 46h44" stroke="#b0afbe" opacity=".38"/>
  <path d="M255 372l11-17 11 17-11 17z" fill="#f7c77e" stroke="#f6f5fa"/><path d="m266 356v32" stroke="#373840"/>`;
const steps = repeat(8, i => `<path d="M${255-i*22} ${468+i*14}h${290+i*44}l16 10H${239-i*22}Z" fill="#373840" stroke="#b0afbe" stroke-opacity=".38"/>`);
export const scene = `<svg viewBox="0 0 800 600" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
  <defs>
    <g id="pine"><path d="M0-109l-15 42 8-3-18 37 10-4-18 37h66L15-37l10 4L7-70l8 3Z"/></g>
    <path id="spark" d="M0-11 2-2 9 0 2 2 0 11-2 2-9 0-2-2Z"/>
    <clipPath id="gate"><path d="M290 468V300a110 110 0 0 1 220 0v168Z"/></clipPath>
  </defs>
  <path fill="#24252d" d="M0 0h800v600H0z"/>
  <g fill="#c7b7ff"><circle cx="400" cy="326" r="268" opacity=".07"/><circle cx="400" cy="326" r="211" opacity=".09"/>
    ${stars}<use href="#spark" x="217" y="145"/><use href="#spark" x="653" y="207"/><use href="#spark" x="445" y="75"/></g>
  <g stroke="#c7b7ff" fill="none" opacity=".38">
    <circle cx="400" cy="326" r="203"/><circle cx="400" cy="326" r="210"/>
    <path d="M130 252l82-47 43 10 53-33M538 190l38-48 50 4 74-81"/>
  </g>
  <path d="M0 310 90 206l120 121 44-39 185 98 143-120 31 14 110-110 77 80v284H0Z" fill="#b0afbe" opacity=".3"/>
  <path d="m0 331 91-125-11 59 45 68 85 28 79-59 125 137 161-133 38 23 110-159-31 108 108 43v203H0Z" fill="#373840"/>
  <g fill="#1b1c22">${trees(34,461)}</g>
  <path d="m0 412 130 30 219-12 178 4 273-16v182H0Z" fill="#1b1c22"/>
  <path d="M245 468V300a155 155 0 0 1 310 0v168Z" fill="#16171c"/>
  ${masonry}${tower}<g transform="translate(800) scale(-1 1)">${tower}</g>
  <g clip-path="url(#gate)">
    <path fill="#c7b7ff" d="M280 160h240v310H280z"/>
    <circle cx="400" cy="313" r="59" fill="#f6f5fa"/>
    <path d="m280 363 48-47 50 61 49-23 35 18 58-70v170H280Z" fill="#b0afbe"/>
    <path d="M280 382l88 20 95-15 57-27v110H280Z" fill="#373840"/>
    <path d="M370 394q122 14 10 38l91 36H320q-27-29 79-48 41-11-29-26" fill="#f7c77e"/>
    <g class="doors">
      <path fill="#1b1c22" d="M285 180h230v300H285z"/>
      <path d="M400 180v288m-92-2V301a92 92 0 0 1 184 0v165M331 467V300a69 69 0 0 1 138 0v167M290 412h220M290 300h220" fill="none" stroke="#c7b7ff" opacity=".35" stroke-width="2"/>
      <path d="m400 223 17 29-17 29-17-29zM400 414l12 17-12 17-12-17Z" fill="#c7b7ff"/>
      ${[356,444].map((x,i)=>`<g transform="translate(${x} 356)" class="lock${i}">
        <path fill="#24252d" stroke="currentColor" stroke-width="3" d="M0-42 40 0 0 42-40 0Z"/>
        <path class="keyhole" fill="currentColor" d="M-5 1a9 9 0 1 1 10 0l4 14H-9Z"/>
        <g class="seal" fill="#f7c77e" transform="translate(-20 -20)">${i ? shapes.moon : shapes.star}</g></g>`).join('')}
    </g>
  </g>
  <path d="M290 466V300a110 110 0 0 1 220 0v166" fill="none" stroke="#c7b7ff" stroke-width="5"/>
  <path d="M400 108l25 46-25 46-25-46Z" fill="#24252d" stroke="#c7b7ff" stroke-width="3"/>
  <use href="#spark" x="400" y="154" fill="#f7c77e"/>
  ${steps}
  <g fill="#16171c">${trees(30,578,true)}</g>
  <path d="M0 512l121 12 167 76H0zm800-22-145 39-142 71h287z" fill="#16171c"/>
</svg>`;
