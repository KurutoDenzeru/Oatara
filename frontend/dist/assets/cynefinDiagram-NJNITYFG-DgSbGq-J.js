import{t as e}from"./chunk-JWPE2WC7-BddD-YwU.js";import{$ as t,$t as n,Ft as r,It as i,Rt as a,St as o,Tt as s,Xt as c,_t as l,bt as u,dt as d,mt as f,wt as p,xt as m,yt as h}from"./mermaid.core-BVIU4d4C.js";import{n as g}from"./mermaid-parser.core-CUEQwVca.js";var _=n(()=>({domains:new Map,transitions:[]}),`createDefaultData`),v=_(),y={getDomains:n(()=>v.domains,`getDomains`),getTransitions:n(()=>v.transitions,`getTransitions`),setDomains:n(e=>{if(e)for(let n of e){var t;let e=n.domain,r=((t=n.items)==null?[]:t).map(e=>({label:e.label}));v.domains.set(e,{name:e,items:r})}},`setDomains`),setTransitions:n(e=>{e&&(v.transitions=e.filter(e=>e.from!==e.to||(c.warn(`Cynefin: self-loop transition on domain "${e.from}" is not meaningful and will be skipped.`),!1)).map(e=>({from:e.from,to:e.to,label:e.label||void 0})))},`setTransitions`),getConfig:n(()=>t({...h.cynefin,...o().cynefin}),`getConfig`),clear:n(()=>{f(),v=_()},`clear`),setAccTitle:i,getAccTitle:m,setDiagramTitle:a,getDiagramTitle:p,getAccDescription:u,setAccDescription:r},b=n(t=>{e(t,y),y.setDomains(t.domains),y.setTransitions(t.transitions)},`populate`),x={parse:n(async e=>{let t=await g(`cynefin`,e);c.debug(t),b(t)},`parse`)};function S(e){let t=e+0x6d2b79f5|0;return t=Math.imul(t^t>>>15,t|1),t^=t+Math.imul(t^t>>>7,t|61),((t^t>>>14)>>>0)/4294967296}n(S,`seededRandom`);function C(e){let t=0;for(let n=0;n<e.length;n++){let r=e.charCodeAt(n);t=(t<<5)-t+r,t|=0}return t}n(C,`hashString`);function w(e,t){return typeof e==`number`&&Number.isFinite(e)&&e!==0?e:C(t)}n(w,`resolveSeed`);function T(e,t,n,r){let i=e/2,a=r==null?e*.015:r,o=t/7,s=[];for(let e=0;e<=7;e++){let t=S(n+e*17)*a*2-a;s.push({x:i+t,y:e*o})}let c=`M${s[0].x},${s[0].y}`;for(let e=0;e<s.length-1;e++){let t=s[e],r=s[e+1],i=(t.y+r.y)/2,o=e%2==0?1:-1,l=a*1.5*o*S(n+e*31+7),u=t.x+l,d=i,f=r.x-l;c+=` C${u},${d} ${f},${i} ${r.x},${r.y}`}return c}n(T,`generateFoldPath`);function E(e,t,n,r){let i=t/2,a=r==null?t*.015:r,o=e/7,s=[];for(let e=0;e<=7;e++){let t=S(n+e*23)*a*2-a;s.push({x:e*o,y:i+t})}let c=`M${s[0].x},${s[0].y}`;for(let e=0;e<s.length-1;e++){let t=s[e],r=s[e+1],i=(t.x+r.x)/2,o=e%2==0?1:-1,l=a*1.5*o*S(n+e*37+11),u=i,d=t.y+l,f=i,p=r.y-l;c+=` C${u},${d} ${f},${p} ${r.x},${r.y}`}return c}n(E,`generateHorizontalBoundary`);function D(e,t){let n=e/2,r=t*.5,i=t,a=e*.03;return[`M${n},${r}`,`C${n+a},${r+(i-r)*.2}`,`${n-a*1.5},${r+(i-r)*.55}`,`${n+a*.5},${r+(i-r)*.75}`,`C${n-a},${r+(i-r)*.85}`,`${n+a*.3},${r+(i-r)*.95}`,`${n},${i}`].join(` `)}n(D,`generateCliffPath`);function O(e,t,n,r){return[`M${e-n},${t}`,`A${n},${r} 0 1,1 ${e+n},${t}`,`A${n},${r} 0 1,1 ${e-n},${t}`,`Z`].join(` `)}n(O,`generateConfusionPath`);var k={complex:{model:`Probe → Sense → Respond`,practice:`Emergent Practices`},complicated:{model:`Sense → Analyse → Respond`,practice:`Good Practices`},clear:{model:`Sense → Categorise → Respond`,practice:`Best Practices`},chaotic:{model:`Act → Sense → Respond`,practice:`Novel Practices`},confusion:{model:``,practice:`Disorder`}},A=n((e,t)=>{let n=e/2,r=t/2;return{complex:{cx:n/2,cy:r/2,x:0,y:0,w:n,h:r},complicated:{cx:n+n/2,cy:r/2,x:n,y:0,w:n,h:r},chaotic:{cx:n/2,cy:r+r/2,x:0,y:r,w:n,h:r},clear:{cx:n+n/2,cy:r+r/2,x:n,y:r,w:n,h:r},confusion:{cx:n,cy:r,x:n*.7,y:r*.7,w:n*.6,h:r*.6}}},`getDomainLayouts`),j=n(()=>{let e=s(),n=o();return t(e,n.themeVariables).cynefin},`getCynefinDomainColors`),M=3,N={draw:n((e,t,n,r)=>{var i;let a=r.db,o=a.getDomains(),s=a.getTransitions(),u=a.getDiagramTitle(),f=a.getAccTitle(),p=a.getAccDescription(),m=a.getConfig(),h=j();c.debug(`Rendering Cynefin diagram`);let g=m.width,_=m.height,v=m.padding,y=m.showDomainDescriptions,b=m.boundaryAmplitude,x=g+v*2,S=_+v*2,C={complex:h.complexBg,complicated:h.complicatedBg,clear:h.clearBg,chaotic:h.chaoticBg,confusion:h.confusionBg},N=d(t);l(N,S,x,(i=m.useMaxWidth)==null||i),N.attr(`viewBox`,`0 0 ${x} ${S}`),f&&N.append(`title`).text(f),p&&N.append(`desc`).text(p);let P=N.append(`g`).attr(`transform`,`translate(${v}, ${v})`),F=A(g,_),I=w(m.seed,t),L=P.append(`g`).attr(`class`,`cynefin-backgrounds`),R=[`complex`,`complicated`,`chaotic`,`clear`];for(let e of R){let t=F[e];L.append(`rect`).attr(`class`,`cynefinDomain`).attr(`x`,t.x).attr(`y`,t.y).attr(`width`,t.w).attr(`height`,t.h).attr(`fill`,C[e]).attr(`fill-opacity`,.4).attr(`stroke`,`none`)}let z=P.append(`g`).attr(`class`,`cynefin-boundaries`);z.append(`path`).attr(`class`,`cynefinBoundary`).attr(`d`,T(g,_,I,b)).attr(`fill`,`none`),z.append(`path`).attr(`class`,`cynefinBoundary`).attr(`d`,E(g,_,I+100,b)).attr(`fill`,`none`),z.append(`path`).attr(`class`,`cynefinCliff`).attr(`d`,D(g,_)).attr(`fill`,`none`);let B=g*.15,V=_*.15;P.append(`path`).attr(`class`,`cynefinConfusion`).attr(`d`,O(g/2,_/2,B,V)).attr(`fill`,C.confusion).attr(`fill-opacity`,.5);let H=P.append(`g`).attr(`class`,`cynefin-labels`);for(let e of R){let t=F[e];H.append(`text`).attr(`class`,`cynefinDomainLabel`).attr(`x`,t.cx).attr(`y`,y?t.cy-30:t.cy).attr(`text-anchor`,`middle`).attr(`dominant-baseline`,`middle`).text(e.charAt(0).toUpperCase()+e.slice(1))}if(H.append(`text`).attr(`class`,`cynefinDomainLabel`).attr(`x`,g/2).attr(`y`,y?_/2-10:_/2).attr(`text-anchor`,`middle`).attr(`dominant-baseline`,`middle`).text(`Confusion`),y){let e=P.append(`g`).attr(`class`,`cynefin-subtitles`);for(let t of R){let n=F[t],r=k[t];e.append(`text`).attr(`class`,`cynefinSubtitle`).attr(`x`,n.cx).attr(`y`,n.cy-10).attr(`text-anchor`,`middle`).attr(`dominant-baseline`,`middle`).text(r.model),e.append(`text`).attr(`class`,`cynefinSubtitle`).attr(`x`,n.cx).attr(`y`,n.cy+5).attr(`text-anchor`,`middle`).attr(`dominant-baseline`,`middle`).text(r.practice)}e.append(`text`).attr(`class`,`cynefinSubtitle`).attr(`x`,g/2).attr(`y`,_/2+8).attr(`text-anchor`,`middle`).attr(`dominant-baseline`,`middle`).text(k.confusion.practice)}let U=P.append(`g`).attr(`class`,`cynefin-items`);for(let e of[`complex`,`complicated`,`chaotic`,`clear`,`confusion`]){let t=o.get(e);if(!t||t.items.length===0)continue;let n=F[e],r=e===`confusion`,i=t.items,a=0;r&&t.items.length>M&&(a=t.items.length-M,i=t.items.slice(0,M));let s;if(r){let e=y?22:14;s=n.cy+e}else s=n.cy+(y?25:15);if([...i].forEach((t,r)=>{let i=s+r*30,a=U.append(`g`),o=a.append(`text`).attr(`class`,`cynefinItemText`).attr(`x`,0).attr(`y`,13).attr(`text-anchor`,`middle`).attr(`dominant-baseline`,`central`).text(t.label),c=t.label.length*7,l=o.node();if(l&&typeof l.getBBox==`function`){let e=l.getBBox();e.width>0&&(c=e.width)}let u=c+20,d=n.cx-u/2;a.attr(`transform`,`translate(${d}, ${i})`),a.insert(`rect`,`text`).attr(`class`,`cynefinItem`).attr(`x`,0).attr(`y`,0).attr(`width`,u).attr(`height`,26).attr(`rx`,4).attr(`ry`,4).attr(`fill`,C[e]).attr(`fill-opacity`,.95),o.attr(`x`,u/2).attr(`y`,13)}),a>0){let t=s+i.length*30,r=`+${a} more`,o=U.append(`g`),c=o.append(`text`).attr(`class`,`cynefinItemText`).attr(`x`,0).attr(`y`,13).attr(`text-anchor`,`middle`).attr(`dominant-baseline`,`central`).text(r),l=r.length*7,u=c.node();if(u&&typeof u.getBBox==`function`){let e=u.getBBox();e.width>0&&(l=e.width)}let d=l+20,f=n.cx-d/2;o.attr(`transform`,`translate(${f}, ${t})`),o.insert(`rect`,`text`).attr(`class`,`cynefinItemOverflow`).attr(`x`,0).attr(`y`,0).attr(`width`,d).attr(`height`,26).attr(`rx`,4).attr(`ry`,4).attr(`fill`,C[e]).attr(`fill-opacity`,.6),c.attr(`x`,d/2).attr(`y`,13)}}if(s.length>0){let e=N.select(`defs`).empty()?N.append(`defs`):N.select(`defs`),n=`cynefin-arrow-${t}`;e.append(`marker`).attr(`id`,n).attr(`viewBox`,`0 0 10 10`).attr(`refX`,9).attr(`refY`,5).attr(`markerWidth`,6).attr(`markerHeight`,6).attr(`orient`,`auto-start-reverse`).append(`path`).attr(`d`,`M 0 0 L 10 5 L 0 10 z`).attr(`class`,`cynefinArrowHead`);let r=P.append(`g`).attr(`class`,`cynefin-arrows`);s.forEach(e=>{let t=F[e.from],i=F[e.to];if(!t||!i)return;if(e.from===e.to){c.warn(`Cynefin renderer: skipping self-loop on domain "${e.from}"`);return}let a=t.cx,o=t.cy,s=i.cx,l=i.cy,u=(a+s)/2,d=(o+l)/2,f=s-a,p=l-o,m=Math.sqrt(f*f+p*p),h=m*.15,g=-p/m,_=f/m,v=u+g*h,y=d+_*h;r.append(`path`).attr(`class`,`cynefinArrowLine`).attr(`d`,`M${a},${o} Q${v},${y} ${s},${l}`).attr(`fill`,`none`).attr(`marker-end`,`url(#${n})`),e.label&&r.append(`text`).attr(`class`,`cynefinArrowLabel`).attr(`x`,v).attr(`y`,y-6).attr(`text-anchor`,`middle`).attr(`dominant-baseline`,`auto`).text(e.label)})}u&&P.append(`text`).attr(`class`,`cynefinTitle`).attr(`x`,g/2).attr(`y`,-v/2).attr(`text-anchor`,`middle`).attr(`dominant-baseline`,`middle`).text(u)},`draw`)},P=n(()=>{let e=s(),n=o();return t(e,n.themeVariables).cynefin},`getCynefinTheme`),F={parser:x,db:y,renderer:N,styles:n(()=>{let e=P();return`
	.cynefinDomain {
		stroke: none;
	}
	.cynefinDomainLabel {
		font-size: ${e.domainFontSize}px;
		font-weight: bold;
		fill: ${e.labelColor};
	}
	.cynefinSubtitle {
		font-size: ${e.itemFontSize-1}px;
		fill: ${e.textColor};
		font-style: italic;
	}
	.cynefinItem {
		fill-opacity: 0.95;
		stroke: ${e.boundaryColor};
		stroke-width: 1;
	}
	.cynefinItemText {
		font-size: ${e.itemFontSize}px;
		fill: ${e.textColor};
	}
	.cynefinItemOverflow {
		fill-opacity: 0.6;
		stroke: ${e.boundaryColor};
		stroke-width: 1;
		stroke-dasharray: 3 2;
	}
	.cynefinBoundary {
		stroke: ${e.boundaryColor};
		stroke-width: ${e.boundaryWidth};
		stroke-dasharray: 6 3;
	}
	.cynefinCliff {
		stroke: ${e.cliffColor};
		stroke-width: ${e.cliffWidth};
	}
	.cynefinConfusion {
		stroke: ${e.boundaryColor};
		stroke-width: 1.5;
		stroke-dasharray: 4 2;
	}
	.cynefinArrowLine {
		stroke: ${e.arrowColor};
		stroke-width: ${e.arrowWidth};
		fill: none;
	}
	.cynefinArrowHead {
		fill: ${e.arrowColor};
		stroke: none;
	}
	.cynefinArrowLabel {
		font-size: ${e.itemFontSize-1}px;
		fill: ${e.textColor};
	}
	.cynefinTitle {
		font-size: ${e.domainFontSize+2}px;
		font-weight: bold;
		fill: ${e.labelColor};
	}
	`},`styles`)};export{F as diagram};