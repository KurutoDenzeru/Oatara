import{t as e}from"./chunk-JWPE2WC7-BddD-YwU.js";import{$ as t,$t as n,Ft as r,It as i,Rt as a,St as o,Xt as s,_t as c,bt as l,dt as u,mt as d,wt as f,xt as p,yt as m}from"./mermaid.core-BVIU4d4C.js";import{n as h}from"./mermaid-parser.core-CUEQwVca.js";var g,_=m.packet,v=(g=class{constructor(){this.packet=[],this.setAccTitle=i,this.getAccTitle=p,this.setDiagramTitle=a,this.getDiagramTitle=f,this.getAccDescription=l,this.setAccDescription=r}getConfig(){let e=t({..._,...o().packet});return e.showBits&&(e.paddingY+=10),e}getPacket(){return this.packet}pushWord(e){e.length>0&&this.packet.push(e)}clear(){d(),this.packet=[]}},n(g,`PacketDB`),g),y=1e4,b=n((t,n)=>{e(t,n);let r=-1,i=[],a=1,{bitsPerRow:o}=n.getConfig();for(let{start:e,end:u,bits:d,label:f}of t.blocks){var c;if(e!==void 0&&u!==void 0&&u<e)throw Error(`Packet block ${e} - ${u} is invalid. End must be greater than start.`);if(e!=null||(e=r+1),e!==r+1){var l;throw Error(`Packet block ${e} - ${(l=u)==null?e:l} is not contiguous. It should start from ${r+1}.`)}if(d===0)throw Error(`Packet block ${e} is invalid. Cannot have a zero bit field.`);for(u!=null||(u=e+((c=d)==null?1:c)-1),d!=null||(d=u-e+1),r=u,s.debug(`Packet block ${e} - ${r} with label ${f}`);i.length<=o+1&&n.getPacket().length<y;){let[t,r]=x({start:e,end:u,bits:d,label:f},a,o);if(i.push(t),t.end+1===a*o&&(n.pushWord(i),i=[],a++),!r)break;({start:e,end:u,bits:d,label:f}=r)}}n.pushWord(i)},`populate`),x=n((e,t,n)=>{if(e.start===void 0)throw Error(`start should have been set during first phase`);if(e.end===void 0)throw Error(`end should have been set during first phase`);if(e.start>e.end)throw Error(`Block start ${e.start} is greater than block end ${e.end}.`);if(e.end+1<=t*n)return[e,void 0];let r=t*n-1,i=t*n;return[{start:e.start,end:r,label:e.label,bits:r-e.start},{start:i,end:e.end,label:e.label,bits:e.end-i}]},`getNextFittingBlock`),S={parser:{yy:void 0},parse:n(async e=>{var t;let n=await h(`packet`,e),r=(t=S.parser)==null?void 0:t.yy;if(!(r instanceof v))throw Error(`parser.parser?.yy was not a PacketDB. This is due to a bug within Mermaid, please report this issue at https://github.com/mermaid-js/mermaid/issues.`);s.debug(n),b(n,r)},`parse`)},C=n((e,t,n,r)=>{let i=r.db,a=i.getConfig(),{rowHeight:o,paddingY:s,bitWidth:l,bitsPerRow:d}=a,f=i.getPacket(),p=i.getDiagramTitle(),m=o+s,h=m*(f.length+1)-(p?0:o),g=l*d+2,_=u(t);_.attr(`viewBox`,`0 0 ${g} ${h}`),c(_,h,g,a.useMaxWidth);for(let[e,t]of f.entries())w(_,t,e,a);_.append(`text`).text(p).attr(`x`,g/2).attr(`y`,h-m/2).attr(`dominant-baseline`,`middle`).attr(`text-anchor`,`middle`).attr(`class`,`packetTitle`)},`draw`),w=n((e,t,n,{rowHeight:r,paddingX:i,paddingY:a,bitWidth:o,bitsPerRow:s,showBits:c,bitOrder:l})=>{let u=e.append(`g`),d=n*(r+a)+a,f=l===`descending`;for(let e of t){let t=e.end-e.start+1,n=e.start%s,a=(f?s-n-t:n)*o+1,l=t*o-i;if(u.append(`rect`).attr(`x`,a).attr(`y`,d).attr(`width`,l).attr(`height`,r).attr(`class`,`packetBlock`),u.append(`text`).attr(`x`,a+l/2).attr(`y`,d+r/2).attr(`class`,`packetLabel`).attr(`dominant-baseline`,`middle`).attr(`text-anchor`,`middle`).text(e.label),!c)continue;let[p,m]=f?[e.end,e.start]:[e.start,e.end],h=t===1,g=d-2;u.append(`text`).attr(`x`,a+(h?l/2:0)).attr(`y`,g).attr(`class`,`packetByte start`).attr(`dominant-baseline`,`auto`).attr(`text-anchor`,h?`middle`:`start`).text(p),h||u.append(`text`).attr(`x`,a+l).attr(`y`,g).attr(`class`,`packetByte end`).attr(`dominant-baseline`,`auto`).attr(`text-anchor`,`end`).text(m)}},`drawWord`),T={draw:C},E={byteFontSize:`10px`,startByteColor:`black`,endByteColor:`black`,labelColor:`black`,labelFontSize:`12px`,titleColor:`black`,titleFontSize:`14px`,blockStrokeColor:`black`,blockStrokeWidth:`1`,blockFillColor:`#efefef`},D={parser:S,get db(){return new v},renderer:T,styles:n(({packet:e}={})=>{let n=t(E,e);return`
	.packetByte {
		font-size: ${n.byteFontSize};
	}
	.packetByte.start {
		fill: ${n.startByteColor};
	}
	.packetByte.end {
		fill: ${n.endByteColor};
	}
	.packetLabel {
		fill: ${n.labelColor};
		font-size: ${n.labelFontSize};
	}
	.packetTitle {
		fill: ${n.titleColor};
		font-size: ${n.titleFontSize};
	}
	.packetBlock {
		stroke: ${n.blockStrokeColor};
		stroke-width: ${n.blockStrokeWidth};
		fill: ${n.blockFillColor};
	}
	`},`styles`)};export{D as diagram};