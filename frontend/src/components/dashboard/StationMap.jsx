import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Maximize2 } from 'lucide-react';
import { hasStationMarker, pm25Color } from './dashboardData.js';

const legend = ['≤ 15', '> 15–25', '> 25–37.5', '> 37.5–75', '> 75'];
const colors = [15, 25, 37.5, 75, 76].map(pm25Color);
const districtFill = feature => feature.properties.b ? '#fff' : '#f1f5ff';

export default function StationMap({ stations, selected, onSelect, scope, status }) {
  const host = useRef(null);
  const container = useRef(null);
  const map = useRef(null);
  const [error, setError] = useState('');
  const [fullscreen, setFullscreen] = useState(false);
  const markerCount = stations.filter(hasStationMarker).length;
  useEffect(() => {
    const controller = new AbortController();
    const surface = host.current;
    const instance = L.map(surface, { scrollWheelZoom: false }).setView([13.75, 100.5], 9);
    map.current = instance;
    const districtPane = instance.createPane('district-boundaries');
    districtPane.style.zIndex = '400';
    const provincePane = instance.createPane('province-boundaries');
    provincePane.style.zIndex = '410';
    provincePane.style.pointerEvents = 'none';
    fetch(new URL('bmr-boundaries.geojson', document.baseURI), { signal: controller.signal })
      .then(response => { if (!response.ok) throw new Error(); return response.json(); })
      .then(data => {
        if (controller.signal.aborted) return;
        const districts = L.geoJSON(data.dist, {
          pane: 'district-boundaries',
          interactive: true,
          style: feature => ({
            className: 'station-map-district', color: '#c9d6f5', weight: 1,
            fill: true, fillColor: districtFill(feature), fillOpacity: 1,
          }),
          onEachFeature(feature, layer) {
            const { n, p } = feature.properties;
            const label = document.createElement('span');
            label.lang = 'th';
            label.textContent = [n, p].filter(Boolean).join(' · ');
            layer.bindTooltip(label, { sticky: true });
            layer.on('mouseover', () => layer.setStyle({ fillColor: '#dde8ff' }));
            layer.on('mouseout', () => layer.setStyle({ fillColor: districtFill(feature) }));
          },
        }).addTo(instance);
        const districtByPath = new Map(districts.getLayers().map(layer => [layer.getElement(), layer]));
        let districtUnderMarker;
        function clearForwardedHover() {
          districtUnderMarker?.fire('mouseout');
          districtUnderMarker = undefined;
        }
        // The marker stays the click target. Only forward hover to the district underneath.
        surface.addEventListener('mousemove', event => {
          if (event.buttons || !event.target.closest('.station-marker')) {
            if (districtUnderMarker?.getElement() === event.target && !event.buttons) {
              districtUnderMarker = undefined;
            } else {
              clearForwardedHover();
            }
            return;
          }
          const path = document.elementsFromPoint(event.clientX, event.clientY).find(element => districtByPath.has(element));
          const district = districtByPath.get(path);
          if (!district) {
            clearForwardedHover();
            return;
          }
          const hover = { originalEvent: event, latlng: instance.mouseEventToLatLng(event) };
          if (district !== districtUnderMarker) {
            clearForwardedHover();
            districtUnderMarker = district;
            district.fire('mouseover', hover);
          }
          district.fire('mousemove', hover);
        }, { signal: controller.signal });
        surface.addEventListener('mouseleave', clearForwardedHover, { signal: controller.signal });
        instance.on('movestart', clearForwardedHover);
        const regions = L.geoJSON(data.prov, {
          pane: 'province-boundaries', interactive: false,
          style: { fill: false, color: '#7f9bea', weight: 2 },
        }).addTo(instance);
        instance.fitBounds(regions.getBounds(), { padding: [14, 14] });
        instance.attributionControl.addAttribution('GeoThai · OCHA COD-AB / Royal Thai Survey Department · CC BY 3.0 IGO');
      }).catch(() => { if (!controller.signal.aborted) setError('District and province boundaries could not be loaded.'); });
    const resize = new ResizeObserver(() => instance.invalidateSize());
    resize.observe(surface);
    const changed = () => {
      const expanded = document.fullscreenElement === container.current;
      setFullscreen(expanded);
      if (expanded) instance.scrollWheelZoom.enable();
      else instance.scrollWheelZoom.disable();
    };
    document.addEventListener('fullscreenchange', changed);
    return () => {
      controller.abort();
      resize.disconnect();
      document.removeEventListener('fullscreenchange', changed);
      instance.remove();
    };
  }, []);
  useEffect(() => {
    const layer = L.layerGroup().addTo(map.current);
    for (const row of stations.filter(hasStationMarker)) {
      const isSelected = selected === row.stationId;
      const content = document.createElement('div');
      content.className = 'size-full';
      const pin = document.createElement('span');
      pin.className = 'station-pin';
      pin.style.backgroundColor = pm25Color(row.pm25);
      pin.textContent = String(Math.round(row.pm25));
      content.append(pin);
      if (isSelected) {
        const stationLabel = document.createElement('span');
        stationLabel.className = 'station-marker-label';
        stationLabel.textContent = row.stationId;
        content.append(stationLabel);
      }
      const icon = L.divIcon({
        className: isSelected ? 'station-marker station-marker-selected' : 'station-marker',
        iconSize: [36, 36],
        html: content,
      });
      const label = `Station ${row.stationId}, ${row.pm25.toFixed(2)} µg/m³`;
      L.marker([row.lat, row.lon], { icon, title: label, alt: label,
        opacity: selected && selected !== row.stationId ? .4 : 1, zIndexOffset: selected === row.stationId ? 500 : 0 })
        .on('click', () => onSelect(row.stationId)).addTo(layer);
    }
    return () => layer.remove();
  }, [stations, selected, onSelect]);
  return (
    <div ref={container} className="relative min-w-0 rounded-xl bg-[#edf3ff] p-2">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-2 text-sm text-slate-600">
        <span>{scope}</span>
        {document.fullscreenEnabled && <button type="button" className="flex items-center gap-2 rounded-lg bg-white px-3 py-2 font-semibold"
          onClick={() => (fullscreen ? document.exitFullscreen() : container.current.requestFullscreen()).catch(() => setError('Fullscreen is unavailable.'))}>
          <Maximize2 size={15} aria-hidden /> {fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
        </button>}
      </div>
      <div ref={host} aria-label="Bangkok metropolitan station map" className="isolate h-[clamp(17rem,38vw,28rem)] rounded-xl bg-[#e5eeff] fullscreen-map" />
      {error && <p role="status" className="p-2 text-sm">{error}</p>}
      {status === 'success' && !markerCount && (
        <p role="status" lang="th" className="px-2 pt-2 text-sm text-slate-600">ไม่พบพิกัดสถานีที่มีค่า PM2.5 เฉลี่ยในช่วงที่เลือก</p>
      )}
      {status === 'error' && <p role="status" lang="th" className="px-2 pt-2 text-sm text-slate-600">โหลดข้อมูลสถานีไม่สำเร็จ</p>}
      <div className="flex flex-wrap items-center justify-between gap-x-4 px-2 py-2">
      <ul aria-label="PM2.5 concentration legend, not AQI" className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
        {legend.map((range, i) => <li key={range} className="flex items-center gap-2">
          <span className="size-3 rounded-full" style={{ background: colors[i] }} />{range} µg/m³
        </li>)}
      </ul>
        {status === 'success' && <p lang="th" className="ml-auto text-xs text-slate-600">
          แสดง {markerCount} จากทั้งหมด {stations.length} สถานี
        </p>}
      </div>
    </div>
  );
}
