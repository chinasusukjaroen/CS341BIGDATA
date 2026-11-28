const S=D.s,V=[{k:'t',l:'อุณหภูมิ',u:'°C'},{k:'h',l:'ความชื้นสัมพัทธ์',u:'%'},{k:'p',l:'ปริมาณฝน',u:'mm/วัน'},{k:'ph',l:'ชั่วโมงฝนตก',u:'ชม./วัน'},{k:'w',l:'ความเร็วลมสูงสุด',u:'km/h'}];
const SE=[['all','ทั้งปี'],['cool','หนาว (พ.ย.–ก.พ.)'],['hot','ร้อน (มี.ค.–พ.ค.)'],['rainy','ฝน (มิ.ย.–ต.ค.)']];
const MN=['ม.ค.','ก.พ.','มี.ค.','เม.ย.','พ.ค.','มิ.ย.','ก.ค.','ส.ค.','ก.ย.','ต.ค.','พ.ย.','ธ.ค.'];
const mon=S.d.map(d=>+d.slice(5,7)),ses=mon.map(m=>m>=11||m<=2?'cool':m<=5?'hot':'rainy');
const st={s:'all',m:0,id:'all',v:'h'},ch={};
const MF=['มกราคม','กุมภาพันธ์','มีนาคม','เมษายน','พฤษภาคม','มิถุนายน','กรกฎาคม','สิงหาคม','กันยายน','ตุลาคม','พฤศจิกายน','ธันวาคม'],msn=m=>m>=11||m<=2?'cool':m<=5?'hot':'rainy';
const $=i=>document.getElementById(i),css=n=>getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const aqi=v=>v<=15?'#38bdf8':v<=25?'#34d399':v<=37.5?'#fbbf24':v<=75?'#fb923c':'#f87171';
const avg=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:null,f1=v=>v==null?'–':v.toFixed(1);
function pr(x,y){const n=x.length;if(n<10)return null;const mx=avg(x),my=avg(y);let a=0,b=0,c=0;for(let i=0;i<n;i++){const dx=x[i]-mx,dy=y[i]-my;a+=dx*dy;b+=dx*dx;c+=dy*dy}return b&&c?a/Math.sqrt(b*c):null}
function lin(x,y){const mx=avg(x),my=avg(y);let a=0,b=0;for(let i=0;i<x.length;i++){a+=(x[i]-mx)*(y[i]-my);b+=(x[i]-mx)**2}const m=b?a/b:0;return[m,my-m*mx]}
function idx(sk){const r=[];for(let i=0;i<S.pm.length;i++){if((st.s==='all'||ses[i]===st.s)&&(sk||!st.m||mon[i]===st.m)&&(st.id==='all'||S.sid[S.id[i]]===st.id))r.push(i)}return r}
function rank(){if(st.s==='all'&&!st.m)return D.stations;const sum={},cnt={},mx={};for(let i=0;i<S.pm.length;i++){if((st.s==='all'||ses[i]===st.s)&&(!st.m||mon[i]===st.m)){const k=S.sid[S.id[i]];sum[k]=(sum[k]||0)+S.pm[i];cnt[k]=(cnt[k]||0)+1;mx[k]=Math.max(mx[k]||0,S.pm[i])}}return Object.keys(cnt).map(k=>({id:k,avg:sum[k]/cnt[k],max:mx[k]})).sort((a,b)=>b.avg-a.avg)}
function fillMonths(){const ms=[1,2,3,4,5,6,7,8,9,10,11,12].filter(m=>st.s==='all'||msn(m)===st.s);if(!ms.includes(st.m))st.m=0;$('mm').innerHTML='<option value="0">ทุกเดือน</option>'+ms.map(m=>`<option value="${m}">${MF[m-1]}</option>`).join('');$('mm').value=st.m}
function mk(id,cfg){cfg.options=Object.assign({responsive:true,maintainAspectRatio:false,animation:false},cfg.options);ch[id]=new Chart($(id),cfg)}
function ax(t){return{title:{display:!!t,text:t},grid:{color:css('--line')}}}
let fsA;
function setFs(on){
  const c=$('mapcard');c.classList.toggle('fs',on);document.body.style.overflow=on?'hidden':'';
  if(on&&c.requestFullscreen&&!document.fullscreenElement)c.requestFullscreen().catch(()=>{});
  if(!on&&document.fullscreenElement)document.exitFullscreen().catch(()=>{});
  if(fsA){fsA.innerHTML=on?'✕':'⛶';fsA.title=on?'ออกจากเต็มหน้าจอ':'ดูเต็มหน้าจอ'}
  if(map){on?map.scrollWheelZoom.enable():map.scrollWheelZoom.disable();setTimeout(()=>map.invalidateSize(),150)}
}
document.addEventListener('fullscreenchange',()=>{const c=$('mapcard');if(!document.fullscreenElement&&c.classList.contains('fs'))setFs(false);else if(map)setTimeout(()=>map.invalidateSize(),150)});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('mapcard').classList.contains('fs'))setFs(false)});
let map,layer;
function updateMap(){
  if(typeof L==='undefined')return;
  if(!map){
    map=L.map('map',{scrollWheelZoom:false});
    const dl=L.geoJSON(GEO.dist,{style:f=>({fillColor:f.properties.b?'#fff':'#f1f5ff',fillOpacity:1,color:'#c9d6f5',weight:1}),
      onEachFeature:(f,l)=>{const bg=f.properties.b?'#fff':'#f1f5ff';l.bindTooltip(f.properties.n+' · '+f.properties.p,{sticky:true});
        l.on('mouseover',()=>l.setStyle({fillColor:'#dde8ff'})).on('mouseout',()=>l.setStyle({fillColor:bg}))}}).addTo(map);
    L.geoJSON(GEO.prov,{interactive:false,style:{fill:false,color:'#7f9bea',weight:2}}).addTo(map);
    const tiles=L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',{maxZoom:18,attribution:'&copy; OpenStreetMap contributors &copy; CARTO'});
    L.control.layers(null,{'ซ้อนแผนที่ถนน (CARTO)':tiles},{collapsed:false}).addTo(map);
    map.attributionControl.addAttribution('ขอบเขต: GeoThai (OCHA COD-AB / กรมแผนที่ทหาร)');
    map.fitBounds(dl.getBounds(),{padding:[10,10]});layer=L.layerGroup().addTo(map);
    const fc=L.control({position:'topleft'});
    fc.onAdd=()=>{const w=L.DomUtil.create('div','leaflet-bar');fsA=L.DomUtil.create('a','',w);fsA.href='#';fsA.innerHTML='⛶';fsA.title='ดูเต็มหน้าจอ';
      L.DomEvent.disableClickPropagation(w);fsA.onclick=e=>{e.preventDefault();setFs(!$('mapcard').classList.contains('fs'))};return w};
    fc.addTo(map);
  }
  layer.clearLayers();
  const sum={},cnt={};
  for(let i=0;i<S.pm.length;i++){if((st.s==='all'||ses[i]===st.s)&&(!st.m||mon[i]===st.m)){const k=S.sid[S.id[i]];sum[k]=(sum[k]||0)+S.pm[i];cnt[k]=(cnt[k]||0)+1}}
  $('mp').textContent='ตัวเลขในวงกลม = PM2.5 เฉลี่ย ('+SE.find(s=>s[0]===st.s)[1]+(st.m?' · '+MF[st.m-1]:'')+') · คลิกเพื่อกรองสถานีในกราฟอื่น คลิกซ้ำเพื่อยกเลิก';
  Object.entries(D.coords).forEach(([id,ll])=>{
    if(!cnt[id])return;
    const a=sum[id]/cnt[id],cls='pin'+(st.id===id?' sel':st.id!=='all'?' dim':'');
    L.marker(ll,{title:id+' · '+a.toFixed(1)+' µg/m³',icon:L.divIcon({className:'',iconSize:[36,36],html:'<div class="'+cls+'" style="background:'+aqi(a)+'">'+a.toFixed(0)+'</div>'})})
      .on('click',()=>{st.id=st.id===id?'all':id;$('st').value=st.id;render()}).addTo(layer);
  });
}
function render(){
Object.values(ch).forEach(c=>c.destroy());updateMap();Chart.defaults.color=css('--mut');Chart.defaults.font.family="'Prompt',system-ui,sans-serif";Chart.defaults.elements.bar.borderRadius=8;Chart.defaults.elements.bar.borderSkipped=false;
const ix=idx(),vv=V.find(v=>v.k===st.v),pm=ix.map(i=>S.pm[i]);
const over=pm.filter(x=>x>37.5).length;
$('kpi').innerHTML=[['PM2.5 เฉลี่ย',f1(avg(pm)),'µg/m³'],['สูงสุด',f1(pm.length?Math.max(...pm):null),'µg/m³'],['วันที่เกิน 37.5',pm.length?(100*over/pm.length).toFixed(0)+'%':'–','ของจำนวนสถานี-วัน'],['อุณหภูมิ / ความชื้น',f1(avg(ix.map(i=>S.t[i])))+'° / '+f1(avg(ix.map(i=>S.h[i])))+'%','เฉลี่ย'],['ข้อมูลที่ใช้',ix.length.toLocaleString(),'สถานี-วัน (23 สถานี, ข้อมูลอากาศ 20)']].map(k=>`<div class="k"><span>${k[0]}</span><b>${k[1]}</b><span>${k[2]}</span></div>`).join('');
// 1 monthly
const ix2=idx(true),mp=[],mv=[];for(let m=1;m<=12;m++){const r=ix2.filter(i=>mon[i]===m);mp.push(avg(r.map(i=>S.pm[i])));mv.push(avg(r.map(i=>S[st.v][i])))}
mk('c1',{data:{labels:MN,datasets:[{type:'bar',label:'PM2.5',data:mp,backgroundColor:mp.map((v,k)=>v==null?0:aqi(v)+(st.m&&k+1!==st.m?'55':'')),yAxisID:'y'},{type:'line',label:vv.l+' ('+vv.u+')',data:mv,borderColor:css('--acc2'),backgroundColor:css('--acc2'),borderWidth:3,tension:.35,pointRadius:4,yAxisID:'y2'}]},options:{onClick:(e,els)=>{if(els.length){const m=els[0].index+1;if(mp[m-1]!=null){st.m=st.m===m?0:m;$('mm').value=st.m;render()}}},scales:{y:ax('µg/m³'),y2:{position:'right',grid:{drawOnChartArea:false},title:{display:true,text:vv.u}},x:{grid:{display:false}}}}});
// 2 rain
const R=ix.filter(i=>S.p[i]>0),N=ix.filter(i=>S.p[i]<=0),a2=[avg(R.map(i=>S.pm[i])),avg(N.map(i=>S.pm[i]))];
mk('c2',{type:'bar',data:{labels:['ฝนตก','ไม่มีฝน'],datasets:[{data:a2,backgroundColor:a2.map(v=>v==null?0:aqi(v))}]},options:{plugins:{legend:{display:false},tooltip:{callbacks:{afterLabel:c=>'n = '+[R.length,N.length][c.dataIndex].toLocaleString()}}},scales:{y:ax('µg/m³'),x:{grid:{display:false}}}}});
$('n2').textContent=a2[0]!=null&&a2[1]!=null?`ในกลุ่มที่เลือก วันฝนตกมี PM2.5 ต่ำกว่าวันไม่มีฝนประมาณ ${(100*(1-a2[0]/a2[1])).toFixed(0)}% (${f1(a2[0])} vs ${f1(a2[1])})`:'ข้อมูลไม่พอเปรียบเทียบ';
// 3 scatter
const xs=ix.map(i=>S[st.v][i]);let ds=[{label:'สถานี-วัน',data:ix.map((i,j)=>({x:xs[j],y:pm[j]})),pointRadius:2,backgroundColor:css('--acc')+'55'}];
if(xs.length>10){const[m,b]=lin(xs,pm),lo=Math.min(...xs),hi=Math.max(...xs);ds.push({type:'line',label:'แนวโน้ม',data:[{x:lo,y:m*lo+b},{x:hi,y:m*hi+b}],borderColor:'#f43f5e',borderWidth:2,pointRadius:0})}
mk('c3',{type:'scatter',data:{datasets:ds},options:{plugins:{legend:{display:false}},scales:{x:ax(vv.l+' ('+vv.u+')'),y:ax('PM2.5 (µg/m³)')}}});
// 4 correlation
const rs=V.map(v=>pr(ix.map(i=>S[v.k][i]),pm));
mk('c4',{type:'bar',data:{labels:V.map(v=>v.l),datasets:[{data:rs.map(r=>r==null?0:r),backgroundColor:rs.map(r=>r>=0?'#fb7185':'#38bdf8')}]},options:{indexAxis:'y',plugins:{legend:{display:false},tooltip:{callbacks:{label:c=>'r = '+(rs[c.dataIndex]==null?'–':rs[c.dataIndex].toFixed(2))}}},scales:{x:Object.assign(ax('r'),{min:-1,max:1}),y:{grid:{display:false}}}}});
const ok=rs.map((r,i)=>[r,i]).filter(a=>a[0]!=null).sort((a,b)=>Math.abs(b[0])-Math.abs(a[0]));
$('n4').textContent=(ok.length?`ในกลุ่มที่เลือก ตัวแปรที่สัมพันธ์แรงสุดคือ${V[ok[0][1]].l} (r = ${ok[0][0].toFixed(2)})`:'ข้อมูลไม่พอคำนวณ')+(st.s==='all'?' · ค่ารวมทั้งปีปนผลของฤดูกาล ลองกรองฤดูดู':'');
// 5 stations
const RK=rank();$('h5').textContent='อันดับสถานี ('+(st.m?MF[st.m-1]:SE.find(s=>s[0]===st.s)[1])+')';
const sel=st.id!=='all';
mk('c5',{type:'bar',data:{labels:RK.map(s=>s.id),datasets:[{data:RK.map(s=>s.avg),backgroundColor:RK.map(s=>aqi(s.avg)+(sel&&s.id!==st.id?'44':''))}]},options:{indexAxis:'y',onClick:(e,els)=>{if(els.length){const id=RK[els[0].index].id;st.id=st.id===id?'all':id;$('st').value=st.id;render()}},plugins:{legend:{display:false},tooltip:{callbacks:{afterLabel:c=>'สูงสุด '+RK[c.dataIndex].max}}},scales:{x:ax('µg/m³'),y:{grid:{display:false}}}}});
// 6 wind
mk('c6',{type:'bar',data:{labels:D.wind.map(w=>w.d),datasets:[{data:D.wind.map(w=>w.avg),backgroundColor:D.wind.map(w=>aqi(w.avg))}]},options:{plugins:{legend:{display:false},tooltip:{callbacks:{afterLabel:c=>'n = '+D.wind[c.dataIndex].n}}},scales:{y:ax('µg/m³'),x:{grid:{display:false}}}}});
}
$('seg').innerHTML=SE.map(s=>`<button data-s="${s[0]}">${s[1]}</button>`).join('');
function sync(){document.querySelectorAll('#seg button').forEach(b=>b.classList.toggle('on',b.dataset.s===st.s))}
$('seg').onclick=e=>{if(e.target.dataset.s){st.s=e.target.dataset.s;fillMonths();sync();render()}};
const has=new Set(S.sid);
$('st').innerHTML='<option value="all">ทุกสถานี</option>'+D.stations.slice().sort((a,b)=>a.id.localeCompare(b.id)).map(s=>`<option value="${s.id}">${s.id}${has.has(s.id)?'':' (ไม่มีข้อมูลอากาศ)'}</option>`).join('');
$('vv').innerHTML=V.map(v=>`<option value="${v.k}">${v.l}</option>`).join('');$('vv').value=st.v;
$('st').onchange=e=>{st.id=e.target.value;render()};$('vv').onchange=e=>{st.v=e.target.value;render()};
$('mm').onchange=e=>{st.m=+e.target.value;render()};
fillMonths();sync();render();