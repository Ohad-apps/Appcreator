import * as L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const TLV: [number, number] = [32.0853, 34.7818];
const OVERPASS_ENDPOINT = 'https://overpass-api.de/api/interpreter';
const CACHE_TTL_MS = 10 * 60 * 1000;
const DESKTOP_BREAKPOINT = 900;
const PANEL_WIDTH = 440;
const SHEET_HEIGHT_VH = 60;
const WALK_SPEED_M_PER_MIN = 80;

type CategoryKey =
  | 'all'
  | 'cafe'
  | 'restaurant'
  | 'stations'
  | 'parks'
  | 'pharmacy'
  | 'parking'
  | 'super';

interface Category {
  key: CategoryKey;
  label: string;
  emoji: string;
  color: string;
}

const CATEGORIES: Category[] = [
  { key: 'all', label: 'הכל', emoji: '📍', color: '#22d3ee' },
  { key: 'cafe', label: 'קפה', emoji: '☕', color: '#b45309' },
  { key: 'restaurant', label: 'מסעדות', emoji: '🍽️', color: '#b91c1c' },
  { key: 'stations', label: 'תחנות', emoji: '🚌', color: '#1d4ed8' },
  { key: 'parks', label: 'גנים', emoji: '🌳', color: '#15803d' },
  { key: 'pharmacy', label: 'בתי מרקחת', emoji: '💊', color: '#7c3aed' },
  { key: 'parking', label: 'חניונים', emoji: '🅿️', color: '#ca8a04' },
  { key: 'super', label: 'סופר', emoji: '🛒', color: '#0891b2' },
];

const LABEL_OF: Record<Exclude<CategoryKey, 'all'>, string> = {
  cafe: 'קפה',
  restaurant: 'מסעדה',
  stations: 'תחנה',
  parks: 'גן',
  pharmacy: 'בית מרקחת',
  parking: 'חניון',
  super: 'סופר',
};

const OVERPASS_FILTERS: Record<Exclude<CategoryKey, 'all'>, string[]> = {
  cafe: ['amenity=cafe'],
  restaurant: ['amenity=restaurant', 'amenity=fast_food'],
  stations: ['highway=bus_stop', 'railway=station', 'railway=subway_entrance', 'railway=tram_stop'],
  parks: ['leisure=park'],
  pharmacy: ['amenity=pharmacy'],
  parking: ['amenity=parking'],
  super: ['shop=supermarket', 'shop=convenience'],
};

interface Place {
  id: string;
  type: string;
  osmId: number;
  lat: number;
  lon: number;
  name: string;
  category: Exclude<CategoryKey, 'all'>;
  categoryLabel: string;
  emoji: string;
  dist: number;
  address?: string;
  openingHours?: string;
}

const SAMPLES: Omit<Place, 'dist'>[] = [
  {
    id: 'sample-gan-meir', type: 'node', osmId: 1, lat: 32.0785, lon: 34.7740,
    name: 'גן מאיר', category: 'parks', categoryLabel: 'גן', emoji: '🌳',
  },
  {
    id: 'sample-greg-rothschild', type: 'node', osmId: 2, lat: 32.0746, lon: 34.7714,
    name: 'קפה גרג שדרות רוטשילד', category: 'cafe', categoryLabel: 'בית קפה', emoji: '☕',
  },
  {
    id: 'sample-asi-dizengoff', type: 'node', osmId: 3, lat: 32.0788, lon: 34.7729,
    name: 'לאפה אסי דיזנגוף', category: 'restaurant', categoryLabel: 'מסעדה', emoji: '🍽️',
  },
  {
    id: 'sample-bus-rothschild', type: 'node', osmId: 4, lat: 32.0726, lon: 34.7708,
    name: 'תחנת אוטובוס רוטשילד / יהודה הלוי', category: 'stations', categoryLabel: 'תחנה', emoji: '🚌',
  },
  {
    id: 'sample-pharm-dizcenter', type: 'node', osmId: 5, lat: 32.0779, lon: 34.7716,
    name: 'סופר-פארם דיזנגוף סנטר', category: 'pharmacy', categoryLabel: 'בית מרקחת', emoji: '💊',
  },
  {
    id: 'sample-parking-dizcenter', type: 'node', osmId: 6, lat: 32.0786, lon: 34.7710,
    name: 'חניון דיזנגוף סנטר', category: 'parking', categoryLabel: 'חניון', emoji: '🅿️',
  },
  {
    id: 'sample-mega-dizengoff', type: 'node', osmId: 7, lat: 32.0759, lon: 34.7730,
    name: 'מגה בעיר דיזנגוף', category: 'super', categoryLabel: 'סופר', emoji: '🛒',
  },
  {
    id: 'sample-savidor-center', type: 'node', osmId: 8, lat: 32.0833, lon: 34.7939,
    name: 'תחנת רכבת תל אביב סבידור מרכז', category: 'stations', categoryLabel: 'תחנה', emoji: '🚌',
  },
];

const RADIUS_OPTIONS: { value: number; label: string }[] = [
  { value: 500, label: '500 מ׳' },
  { value: 1000, label: '1 ק״מ' },
  { value: 2000, label: '2 ק״מ' },
];

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] ?? c));
}

function categoryOf(tags: Record<string, string>): Exclude<CategoryKey, 'all'> | null {
  const a = tags.amenity;
  if (a === 'cafe') return 'cafe';
  if (a === 'restaurant' || a === 'fast_food') return 'restaurant';
  if (a === 'pharmacy') return 'pharmacy';
  if (a === 'parking') return 'parking';
  if (tags.highway === 'bus_stop') return 'stations';
  const r = tags.railway;
  if (r === 'station' || r === 'subway_entrance' || r === 'tram_stop') return 'stations';
  if (tags.leisure === 'park') return 'parks';
  const s = tags.shop;
  if (s === 'supermarket' || s === 'convenience') return 'super';
  return null;
}

function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const rad = (x: number) => (x * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function fmtDist(m: number): string {
  if (m < 1000) return `${Math.round(m)} מ׳`;
  return `${Number((m / 1000).toFixed(1))} ק״מ`;
}

function walkMin(m: number): number {
  return Math.max(1, Math.round(m / WALK_SPEED_M_PER_MIN));
}

function buildQL(lat: number, lon: number, radius: number): string {
  const latStr = lat.toFixed(6);
  const lonStr = lon.toFixed(6);
  const stmts: string[] = [];
  for (const cat of Object.keys(OVERPASS_FILTERS) as Array<Exclude<CategoryKey, 'all'>>) {
    for (const filter of OVERPASS_FILTERS[cat]) {
      stmts.push(`nwr[${filter}](around:${radius},${latStr},${lonStr});`);
    }
  }
  return `[out:json][timeout:20];(\n${stmts.join('\n')}\n);out center 80;`;
}

function parseElements(elements: unknown[], center: [number, number]): Place[] {
  const seen = new Set<string>();
  const out: Place[] = [];
  for (const raw of elements) {
    const el = raw as Record<string, unknown>;
    const type = el.type;
    if (typeof type !== 'string') continue;
    const id = el.id;
    if (id == null) continue;
    const key = `${type}${String(id)}`;
    if (seen.has(key)) continue;
    const tags = el.tags && typeof el.tags === 'object' ? (el.tags as Record<string, string>) : {};
    const cat = categoryOf(tags);
    if (!cat) continue;
    const centerObj = el.center as Record<string, unknown> | undefined;
    const rawLat = el.lat != null ? el.lat : centerObj?.lat;
    const rawLon = el.lon != null ? el.lon : centerObj?.lon;
    const lat = Number(rawLat);
    const lon = Number(rawLon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    seen.add(key);
    const tagsName = tags.name;
    out.push({
      id: key,
      type,
      osmId: Number(id),
      lat,
      lon,
      name: typeof tagsName === 'string' && tagsName.length > 0 ? esc(tagsName) : LABEL_OF[cat],
      category: cat,
      categoryLabel: LABEL_OF[cat],
      emoji: CATEGORIES.find((c) => c.key === cat)!.emoji,
      dist: haversine(center[0], center[1], lat, lon),
      address:
        tags['addr:street'] || tags['addr:housenumber']
          ? esc(`${tags['addr:street'] ?? ''} ${tags['addr:housenumber'] ?? ''}`.trim())
          : undefined,
      openingHours: tags.opening_hours ? esc(tags.opening_hours) : undefined,
    });
  }
  out.sort((a, b) => a.dist - b.dist);
  return out.slice(0, 60);
}

function readCache(key: string): Place[] | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts: number; places: Place[] };
    if (!parsed || !Array.isArray(parsed.places)) return null;
    if (Date.now() - parsed.ts > CACHE_TTL_MS) return null;
    return parsed.places;
  } catch {
    return null;
  }
}

function writeCache(key: string, places: Place[]): void {
  try {
    localStorage.setItem(key, JSON.stringify({ ts: Date.now(), places }));
  } catch {
    /* ignore quota errors */
  }
}

export default function App() {
  const [center, setCenter] = useState<[number, number]>(TLV);
  const [radius, setRadius] = useState(1000);
  const [filterKey, setFilterKey] = useState<CategoryKey>('all');
  const [live, setLive] = useState<Place[]>([]);
  const [haveLive, setHaveLive] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fetchFailed, setFetchFailed] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [areaName, setAreaName] = useState('מרכז תל אביב');
  const [isMobile] = useState(() => typeof window === 'undefined' || window.innerWidth < DESKTOP_BREAKPOINT);

  const mapRef = useRef<L.Map | null>(null);
  const centerDotRef = useRef<L.Marker | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const layersRef = useRef<Map<string, L.Marker>>(new Map());
  const ctrlRef = useRef<AbortController | null>(null);

  const catByKey = useMemo(() => {
    const m = new Map<Exclude<CategoryKey, 'all'>, Category>();
    for (const c of CATEGORIES) if (c.key !== 'all') m.set(c.key, c);
    return m;
  }, []);

  const samplesWithDist = useMemo(
    () =>
      SAMPLES.map((s) => ({ ...s, dist: haversine(TLV[0], TLV[1], s.lat, s.lon) })),
    [],
  );
  const liveWithDist = useMemo(
    () => live.map((p) => ({ ...p, dist: haversine(center[0], center[1], p.lat, p.lon) })),
    [live, center[0], center[1]],
  );
  const src = useMemo(() => (haveLive ? liveWithDist : samplesWithDist), [haveLive, liveWithDist, samplesWithDist]);
  const filtered = useMemo(
    () =>
      filterKey === 'all'
        ? src
        : src.filter((p) => p.category === filterKey).sort((a, b) => a.dist - b.dist),
    [src, filterKey],
  );

  const fetchPlaces = useCallback(
    async (lat: number, lon: number, rad: number) => {
      if (ctrlRef.current) ctrlRef.current.abort();
      const ctrl = new AbortController();
      ctrlRef.current = ctrl;
      const timer = setTimeout(() => ctrl.abort(), 15000);
      const key = `ov:${lat.toFixed(3)}:${lon.toFixed(3)}:${rad}`;
      try {
        const cached = readCache(key);
        if (cached) {
          setLive(cached);
          setHaveLive(true);
          setErrorMsg(null);
          setFetchFailed(false);
          return;
        }
        setLoading(true);
        const res = await fetch(OVERPASS_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: `data=${encodeURIComponent(buildQL(lat, lon, rad))}`,
          signal: ctrl.signal,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!data || !Array.isArray(data.elements)) throw new Error('תשובה לא תקינה מהשרת');
        const parsed = parseElements(data.elements, [lat, lon]);
        writeCache(key, parsed);
        setLive(parsed);
        setHaveLive(true);
        setErrorMsg(null);
        setFetchFailed(false);
      } catch (e) {
        if (ctrl.signal.aborted) return;
        setFetchFailed(true);
        setErrorMsg('מציג נתוני דוגמה — לא הצלחנו לטעון נתונים חיים');
      } finally {
        clearTimeout(timer);
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await fetchPlaces(center[0], center[1], radius);
      if (cancelled) return;
    })();
    return () => {
      cancelled = true;
    };
  }, [center[0], center[1], radius, fetchPlaces]);

  useEffect(() => {
    const map = mapRef.current;
    const dot = centerDotRef.current;
    if (!map || !dot) return;
    map.setView(center, map.getZoom(), { animate: true, duration: 1 });
    dot.setLatLng(center);
  }, [center[0], center[1]]);

  useEffect(() => {
    const map = L.map('map').setView(TLV, 13);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© OpenStreetMap contributors',
    }).addTo(map);
    const dot = L.marker(TLV, {
      icon: L.divIcon({
        className: 'center-dot',
        html: '<div class="dot"></div>',
        iconSize: [10, 10],
        iconAnchor: [5, 5],
      }),
      zIndexOffset: 1000,
    }).addTo(map);
    mapRef.current = map;
    centerDotRef.current = dot;
    map.on('click', (e: L.LeafletMouseEvent) => {
      const { lat, lng } = e.latlng;
      setCenter([lat, lng]);
      setAreaName('מיקום על המפה');
      setSheetOpen(true);
    });
    return () => {
      map.remove();
      mapRef.current = null;
      centerDotRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const wanted = new Set<string>();
    for (const p of filtered) {
      wanted.add(p.id);
      let marker = layersRef.current.get(p.id);
      if (!marker) {
        const cat = catByKey.get(p.category);
        marker = L.marker([p.lat, p.lon], {
          icon: L.divIcon({
            className: 'pin',
            html: `<div style="width:28px;height:28px;border-radius:50%;background:${
              cat?.color ?? '#64748b'
            };display:flex;align-items:center;justify-content:center;font-size:15px;border:2px solid #ffffff;box-shadow:0 2px 8px rgba(0,0,0,0.45)">${p.emoji}</div>`,
            iconSize: [28, 28],
            iconAnchor: [14, 14],
          }),
        }).addTo(map);
        marker.bindPopup(popupHtml(p));
        marker.on('click', () => onPinClick(p));
        layersRef.current.set(p.id, marker);
      }
      if (!map.hasLayer(marker)) map.addLayer(marker);
    }
    for (const [id, marker] of layersRef.current) {
      if (!wanted.has(id)) {
        map.removeLayer(marker);
        layersRef.current.delete(id);
      }
    }
  }, [filtered, catByKey]);

  useEffect(() => {
    if (!selectedId || !panelRef.current) return;
    const el = panelRef.current.querySelector<HTMLElement>(`[data-card="${CSS.escape(selectedId)}"]`);
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selectedId]);

  const popupHtml = useCallback(
    (p: Place): string => {
      const lines = [
        `<div style="font-weight:700">${esc(p.name)}</div>`,
        `<div style="font-size:12px;color:#64748b">${esc(p.categoryLabel)}</div>`,
        `<div style="font-size:12px;color:#94a3b8;margin-top:4px">${fmtDist(p.dist)} · כ-${walkMin(p.dist)} דק׳ הליכה</div>`,
      ];
      if (p.address) lines.push(`<div style="font-size:12px;margin-top:4px">📍 ${esc(p.address)}</div>`);
      if (p.openingHours) lines.push(`<div style="font-size:12px;margin-top:4px">🕒 ${esc(p.openingHours)}</div>`);
      return `<div style="min-width:150px;direction:ltr">${lines.join('')}</div>`;
    },
    [fmtDist, walkMin, esc],
  );

  const onPinClick = useCallback(
    (p: Place) => {
      setSelectedId(p.id);
      setSheetOpen(true);
      const map = mapRef.current;
      const marker = layersRef.current.get(p.id);
      if (map && marker) {
        map.setView([p.lat, p.lon], 15, { animate: true, duration: 1 });
        marker.openPopup();
      }
    },
    [],
  );

  const onCardTap = useCallback(
    (p: Place) => {
      setSelectedId(p.id);
      setSheetOpen(true);
      const map = mapRef.current;
      const marker = layersRef.current.get(p.id);
      if (map && marker) {
        map.setView([p.lat, p.lon], 15, { animate: true, duration: 1 });
        marker.openPopup();
      }
    },
    [],
  );

  const useMyLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setErrorMsg('לא הצלחנו לקבל מיקום — מציג את מרכז תל אביב');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const { latitude: lat, longitude: lon } = pos.coords;
        setCenter([lat, lon]);
        setAreaName('המיקום שלך');
        setErrorMsg(null);
      },
      () => {
        setErrorMsg('לא הצלחנו לקבל מיקום — מציג את מרכז תל אביב');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  }, []);

  const retryFetch = useCallback(() => {
    setErrorMsg(null);
    setFetchFailed(false);
    void fetchPlaces(center[0], center[1], radius);
  }, [center[0], center[1], radius, fetchPlaces]);

  const rLabel = RADIUS_OPTIONS.find((o) => o.value === radius)?.label || '1 ק״מ';
  const headerSubtitle = `${areaName} · רדיוס ${rLabel} · ${filtered.length} תוצאות`;

  const notice = (
    <div className="notice">
      {errorMsg}
      {fetchFailed ? (
        <button className="notice-btn" onClick={retryFetch}>
          נסה שוב
        </button>
      ) : (
        <button className="notice-btn" onClick={() => setErrorMsg(null)}>
          סגור
        </button>
      )}
    </div>
  );

  return (
    <div className="shell">
      <div id="map" className="map" dir="ltr" />
      <header className="header">
        <div className="header-title">מה יש סביבי</div>
        <div className="header-sub">{headerSubtitle}</div>
        <div className="radius-row">
          {RADIUS_OPTIONS.map((o) => (
            <button
              key={o.value}
              className={`radius-btn ${radius === o.value ? 'radius-btn-active' : ''}`}
              onClick={() => setRadius(o.value)}
            >
              {o.label}
            </button>
          ))}
        </div>
        <div className="chips">
          {CATEGORIES.map((c) => (
            <button
              key={c.key}
              className={`chip ${filterKey === c.key ? 'chip-active' : ''}`}
              onClick={() => setFilterKey(c.key)}
            >
              {c.emoji} {c.label}
            </button>
          ))}
        </div>
      </header>
      <button className="fab" onClick={useMyLocation} style={{ bottom: isMobile && sheetOpen ? `calc(${SHEET_HEIGHT_VH}vh + 1rem)` : '1rem' }}>
        המיקום שלי
      </button>
      <div className="panel" ref={panelRef} style={{ transform: sheetOpen ? 'translateY(0)' : `translateY(${SHEET_HEIGHT_VH}vh)` }}>
        <div className="panel-bar">
          <div className="panel-title">תוצאות קרובות</div>
          <div className="panel-count">{filtered.length} תוצאות</div>
        </div>
        <div className="panel-source">נתונים חיים מ־OpenStreetMap דרך Overpass API · דוגמאות מוצגות עד לטעינה ראשונה</div>
        {errorMsg && notice}
        {loading && (
          <div className="loading-row">
            <div className="spinner"></div>
            מעדכן מהמפה החיה של OpenStreetMap…
          </div>
        )}
        {!loading && filtered.length === 0 && (
          <div className="empty">אין מקומות בקטגוריה הזו ברדיוס שנבחר</div>
        )}
        <div className="list" role="list">
          {filtered.map((p) => (
            <button
              key={p.id}
              className={`card ${selectedId === p.id ? 'card-active' : ''}`}
              data-card={p.id}
              onClick={() => onCardTap(p)}
            >
              <div className="card-emoji">{p.emoji}</div>
              <div className="card-body">
                <div className="card-name">{p.name}</div>
                <div className="card-meta">
                  <span className="card-cat">{p.categoryLabel}</span>
                  <span className="card-dist">{fmtDist(p.dist)}</span>
                </div>
                <div className="card-time">כ־{walkMin(p.dist)} דק׳ הליכה (80 מ׳ לדקה)</div>
                {p.address && <div className="card-line">📍 {p.address}</div>}
                {p.openingHours && <div className="card-line">🕒 {p.openingHours}</div>}
              </div>
              <span className="card-arrow">›</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
