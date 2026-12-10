import{t as e}from"./chunk-JWPE2WC7-BddD-YwU.js";import{$ as t,$t as n,Ct as r,Ft as i,It as a,Rt as o,Xt as s,_t as c,bt as l,dt as u,mt as d,rt as f,wt as p,xt as m,yt as h}from"./mermaid.core-BVIU4d4C.js";import{n as g}from"./mermaid-parser.core-CUEQwVca.js";import{U as _,ht as v}from"./noop-BRgYmI--.js";import{d as y}from"./d3-scale-DbSZdrzX.js";var b=h.pie,x={sections:new Map,showData:!1,config:b},S=x.sections,C=x.showData,w=structuredClone(b),T={getConfig:n(()=>structuredClone(w),`getConfig`),clear:n(()=>{S=new Map,C=x.showData,d()},`clear`),setDiagramTitle:o,getDiagramTitle:p,setAccTitle:a,getAccTitle:m,setAccDescription:i,getAccDescription:l,addSection:n(({label:e,value:t})=>{if(t<0)throw Error(`"${e}" has invalid value: ${t}. Negative values are not allowed in pie charts. All slice values must be >= 0.`);S.has(e)||(S.set(e,t),s.debug(`added new section: ${e}, with value: ${t}`))},`addSection`),getSections:n(()=>S,`getSections`),setShowData:n(e=>{C=e},`setShowData`),getShowData:n(()=>C,`getShowData`)},E=n((t,n)=>{e(t,n),n.setShowData(t.showData),t.sections.map(n.addSection)},`populateDb`),D={parse:n(async e=>{let t=await g(`pie`,e);s.debug(t),E(t,T)},`parse`)},O=n(e=>`
  .pieCircle{
    stroke: ${e.pieStrokeColor};
    stroke-width : ${e.pieStrokeWidth};
    opacity : ${e.pieOpacity};
  }
  .pieCircle.highlighted{
    scale: 1.05;
    opacity: 1;
  }
  .pieCircle.highlightedOnHover:hover{
    transition-duration: 250ms;
    scale: 1.05;
    opacity: 1;
  }
  .pieOuterCircle{
    stroke: ${e.pieOuterStrokeColor};
    stroke-width: ${e.pieOuterStrokeWidth};
    fill: none;
  }
  .pieTitleText {
    text-anchor: middle;
    font-size: ${e.pieTitleTextSize};
    fill: ${e.pieTitleTextColor};
    font-family: ${e.fontFamily};
  }
  .slice {
    font-family: ${e.fontFamily};
    fill: ${e.pieSectionTextColor};
    font-size:${e.pieSectionTextSize};
    // fill: white;
  }
  .legend text {
    fill: ${e.pieLegendTextColor};
    font-family: ${e.fontFamily};
    font-size: ${e.pieLegendTextSize};
  }
`,`getStyles`),k=n(e=>{let t=[...e.values()].reduce((e,t)=>e+t,0),n=[...e.entries()].map(([e,t])=>({label:e,value:t})).filter(e=>e.value/t*100>=1);return v().value(e=>e.value).sort(null)(n)},`createPieArcs`),A={parser:D,db:T,renderer:{draw:n((e,n,i,a)=>{var o,l;s.debug(`rendering pie chart
`+e);let d=a.db,p=r(),m=t(d.getConfig(),p.pie),h=u(n),g=h.append(`g`);g.attr(`transform`,`translate(225,225)`);let{themeVariables:v}=p,[b]=f(v.pieOuterStrokeWidth);b!=null||(b=2);let x=m.legendPosition,S=m.textPosition,C=m.donutHole>0&&m.donutHole<=.9?m.donutHole:0,w=_().innerRadius(C*185).outerRadius(185),T=_().innerRadius(185*S).outerRadius(185*S),E=g.append(`g`);E.append(`circle`).attr(`cx`,0).attr(`cy`,0).attr(`r`,185+b/2).attr(`class`,`pieOuterCircle`);let D=d.getSections(),O=k(D),A=[v.pie1,v.pie2,v.pie3,v.pie4,v.pie5,v.pie6,v.pie7,v.pie8,v.pie9,v.pie10,v.pie11,v.pie12],j=0;D.forEach(e=>{j+=e});let M=O.filter(e=>(e.data.value/j*100).toFixed(0)!==`0`),N=y(A).domain([...D.keys()]);E.selectAll(`mySlices`).data(M).enter().append(`path`).attr(`d`,w).attr(`fill`,e=>N(e.data.label)).attr(`class`,e=>{let t=`pieCircle`;return m.highlightSlice===`hover`?t+=` highlightedOnHover`:m.highlightSlice===e.data.label&&(t+=` highlighted`),t}),E.selectAll(`mySlices`).data(M).enter().append(`text`).text(e=>(e.data.value/j*100).toFixed(0)+`%`).attr(`transform`,e=>`translate(`+T.centroid(e)+`)`).style(`text-anchor`,`middle`).attr(`class`,`slice`);let P=g.append(`text`).text(d.getDiagramTitle()).attr(`x`,0).attr(`y`,-200).attr(`class`,`pieTitleText`),F=[...D.entries()].map(([e,t])=>({label:e,value:t})),I=g.selectAll(`.legend`).data(F).enter().append(`g`).attr(`class`,`legend`);I.append(`rect`).attr(`width`,18).attr(`height`,18).style(`fill`,e=>N(e.label)).style(`stroke`,e=>N(e.label)),I.append(`text`).attr(`x`,22).attr(`y`,14).text(e=>d.getShowData()?`${e.label} [${e.value}]`:e.label);let L=Math.max(...I.selectAll(`text`).nodes().map(e=>{var t;return(t=e==null?void 0:e.getBoundingClientRect().width)==null?0:t})),R=450,z=490,B=F.length*22;switch(x){case`center`:I.attr(`transform`,(e,t)=>{let n=22*F.length/2,r=-L/2-22,i=t*22-n;return`translate(`+r+`,`+i+`)`});break;case`top`:R+=B,I.attr(`transform`,(e,t)=>`translate(${-L/2-22}, ${t*22-185})`),E.attr(`transform`,()=>`translate(0, ${B+22})`);break;case`bottom`:R+=B,I.attr(`transform`,(e,t)=>{let n=-L/2-22,r=t*22- -207;return`translate(`+n+`,`+r+`)`});break;case`left`:z+=22+L,I.attr(`transform`,(e,t)=>{let n=22*F.length/2;return`translate(-207,`+(t*22-n)+`)`}),E.attr(`transform`,()=>`translate(${L+18+4}, 0)`);break;default:z+=22+L,I.attr(`transform`,(e,t)=>{let n=22*F.length/2;return`translate(216,`+(t*22-n)+`)`})}let V=(o=(l=P.node())==null?void 0:l.getBoundingClientRect().width)==null?0:o,H=225-V/2,U=225+V/2,W=Math.min(0,H),G=Math.max(z,U)-W;h.attr(`viewBox`,`${W} 0 ${G} ${R}`),c(h,R,G,m.useMaxWidth)},`draw`)},styles:O};export{A as diagram};