/* SPDX-License-Identifier: GPL-3.0-or-later */
/** Android reports density-independent usable dimensions, not panel pixels.
 * Scale from the short axis; bound the 10-foot typography for atypical displays. */
export function tvLayout(width:number,height:number){
 const w=Math.max(480,Number.isFinite(width)?width:960),h=Math.max(270,Number.isFinite(height)?height:540);
 const scale=Math.min(2,Math.max(.70,Math.min(w/960,h/540)));
 const px=(value:number)=>Math.round(value*scale);
 const gutter=Math.max(px(24),Math.round(w*.038)),gap=px(12);
 const inner=w-gutter*2;
 const nav=px(50),heroHeight=Math.max(px(160),Math.round(h*.43));
 const cards=Math.max(4,Math.min(7,Math.floor(inner/px(136))));
 const posterWidth=Math.floor((inner-gap*(cards-1))/cards);
 return {scale,gutter,gap,inner,nav,heroHeight,cards,posterWidth,posterHeight:Math.round(posterWidth*1.5),avatar:Math.min(px(98),Math.floor((inner-3*gap)/4)-px(16))};
}
