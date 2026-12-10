import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { APIProvider, Map as GoogleMap, AdvancedMarker, Pin, useMap } from '@vis.gl/react-google-maps';
import { MapContainer, TileLayer, CircleMarker, Popup, useMap as useLeafletMap } from 'react-leaflet';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Crosshair,
  ExternalLink,
  Globe,
  Layers,
  Map as MapIcon,
  Navigation,
  Orbit,
  Radio,
  Satellite,
} from 'lucide-react';
import { useAppStore } from '../../utils/store';
import {
  createBrushedMetalRoughnessMap,
  createGlobeLandTexture,
  createPacedLoop,
  createStudioRenderer,
  disposeSceneHierarchy,
  isWebGLAvailable,
  setupStudioLights,
} from './threeEngine';

interface CommandGlobe3DSceneProps {
  heightClass?: string;
}

interface GlobeNodeInfo {
  id: string;
  name: string;
  region: string;
  lat: number;
  lng: number;
  status: 'USER' | 'HQ' | 'ACTIVE' | 'ALERT' | 'HAZARD';
  detail: string;
}

type GlobeRegionPreset = 'me' | 'sa' | 'alerts' | 'global';
type CommandViewMode = 'live-map' | '3d-globe';
type LiveMapStyle = 'hybrid' | 'roadmap' | 'satellite';

const GMAPS_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();

function latLngToVector3(lat: number, lng: number, radius: number, out = new THREE.Vector3()): THREE.Vector3 {
  const phi = THREE.MathUtils.degToRad(90 - lat);
  const theta = THREE.MathUtils.degToRad(lng + 180);
  out.set(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta)
  );
  return out;
}

function createLeoSatellite(brushedMap: THREE.Texture): THREE.Group {
  const sat = new THREE.Group();
  const busMat = new THREE.MeshStandardMaterial({
    color: 0xd97706,
    metalness: 0.9,
    roughness: 0.22,
    roughnessMap: brushedMap,
  });
  const panelMat = new THREE.MeshStandardMaterial({ color: 0x1d4ed8, metalness: 0.72, roughness: 0.25 });
  const dishMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, metalness: 0.85, roughness: 0.2 });

  const bus = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.16, 8), busMat);
  sat.add(bus);

  const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.62, 6).rotateZ(Math.PI / 2), dishMat);
  const wingL = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.015, 0.12), panelMat);
  wingL.position.x = -0.22;
  const wingR = wingL.clone();
  wingR.position.x = 0.22;
  sat.add(strut, wingL, wingR);

  const dish = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.05, 14, 1, true), dishMat);
  dish.position.y = -0.11;
  sat.add(dish);

  const beacon = new THREE.Mesh(
    new THREE.SphereGeometry(0.028, 10, 10),
    new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: new THREE.Color(0x38bdf8), emissiveIntensity: 2.0 })
  );
  beacon.position.y = 0.11;
  sat.add(beacon);

  return sat;
}

/** Smoothly pans/zooms the Google Map & manages the optional live TrafficLayer via useRef */
const GoogleMapCameraAndTraffic: React.FC<{
  targetLat: number;
  targetLng: number;
  targetZoom: number;
  focusSeq: number;
  showTraffic: boolean;
}> = ({ targetLat, targetLng, targetZoom, focusSeq, showTraffic }) => {
  const map = useMap();
  const trafficLayerRef = useRef<google.maps.TrafficLayer | null>(null);
  const lastSeqRef = useRef<number>(-1);

  useEffect(() => {
    if (!map || focusSeq === lastSeqRef.current) return;
    lastSeqRef.current = focusSeq;
    map.panTo({ lat: targetLat, lng: targetLng });
    map.setZoom(targetZoom);
    if (targetZoom >= 15) {
      map.setTilt(45);
    }
  }, [map, targetLat, targetLng, targetZoom, focusSeq]);

  useEffect(() => {
    if (!map || typeof google === 'undefined' || !google.maps?.TrafficLayer) return;
    if (showTraffic) {
      if (!trafficLayerRef.current) {
        trafficLayerRef.current = new google.maps.TrafficLayer();
      }
      trafficLayerRef.current.setMap(map);
    } else if (trafficLayerRef.current) {
      trafficLayerRef.current.setMap(null);
    }
    return () => {
      if (trafficLayerRef.current) {
        trafficLayerRef.current.setMap(null);
      }
    };
  }, [map, showTraffic]);

  return null;
};

/** Smoothly flies the Leaflet fallback map when user jumps to a location or node */
const LeafletFlyController: React.FC<{
  targetLat: number;
  targetLng: number;
  targetZoom: number;
  focusSeq: number;
}> = ({ targetLat, targetLng, targetZoom, focusSeq }) => {
  const map = useLeafletMap();
  const lastSeqRef = useRef<number>(-1);

  useEffect(() => {
    if (!map || focusSeq === lastSeqRef.current) return;
    lastSeqRef.current = focusSeq;
    map.flyTo([targetLat, targetLng], targetZoom, { duration: 1.1 });
  }, [map, targetLat, targetLng, targetZoom, focusSeq]);

  return null;
};

export const CommandGlobe3DScene: React.FC<CommandGlobe3DSceneProps> = ({ heightClass = 'h-[520px]' }) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const organizations = useAppStore((s) => s.organizations);
  const panicEvents = useAppStore((s) => s.panicEvents);
  const dangerZones = useAppStore((s) => s.dangerZones);
  const storeUserLocation = useAppStore((s) => s.userLocation);
  const currentUser = useAppStore((s) => s.currentUser);

  // Default to Live Map so the user immediately sees real live map data instead of just simulations
  const [viewMode, setViewMode] = useState<CommandViewMode>('live-map');
  const [mapStyle, setMapStyle] = useState<LiveMapStyle>('hybrid');
  const [showTraffic, setShowTraffic] = useState(true);
  const [googleQuotaHit, setGoogleQuotaHit] = useState(false);

  const [autoRotate, setAutoRotate] = useState(true);
  const [showArcs, setShowArcs] = useState(true);
  const [showSatellites, setShowSatellites] = useState(true);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [activePreset, setActivePreset] = useState<GlobeRegionPreset>('sa');
  const [webglSupported] = useState(() => isWebGLAvailable());

  // Real live GPS state for "My Location"
  const [myCoords, setMyCoords] = useState<{ lat: number; lng: number; accuracy?: number } | null>(() =>
    storeUserLocation &&
    Number.isFinite(storeUserLocation.lat) &&
    Number.isFinite(storeUserLocation.lng) &&
    (storeUserLocation.lat !== 0 || storeUserLocation.lng !== 0)
      ? { lat: storeUserLocation.lat, lng: storeUserLocation.lng }
      : null
  );
  const [myAddress, setMyAddress] = useState<string>('');
  const [locating, setLocating] = useState(false);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);

  // Live Map camera focus state
  const [mapFocus, setMapFocus] = useState<{ lat: number; lng: number; zoom: number; seq: number }>({
    lat: storeUserLocation?.lat || -26.2041,
    lng: storeUserLocation?.lng || 28.0473,
    zoom: storeUserLocation ? 14 : 6,
    seq: 0,
  });

  // Listen for Google Maps quota/auth events to cleanly fall back to Esri/OSM live tiles
  useEffect(() => {
    const onQuota = () => setGoogleQuotaHit(true);
    window.addEventListener('gmp-quota-exceeded', onQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuota);
  }, []);

  // Keep synced with store userLocation when updated elsewhere in app
  useEffect(() => {
    if (
      storeUserLocation &&
      Number.isFinite(storeUserLocation.lat) &&
      Number.isFinite(storeUserLocation.lng) &&
      (storeUserLocation.lat !== 0 || storeUserLocation.lng !== 0)
    ) {
      setMyCoords((prev) =>
        prev && Math.abs(prev.lat - storeUserLocation.lat) < 0.00001 && Math.abs(prev.lng - storeUserLocation.lng) < 0.00001
          ? prev
          : { lat: storeUserLocation.lat, lng: storeUserLocation.lng, accuracy: prev?.accuracy }
      );
    }
  }, [storeUserLocation]);

  // Build real live nodes (User GPS + live unresolved SOS incidents + real danger zones + real geocoded orgs + Core HQ anchor)
  const nodes = useMemo<GlobeNodeInfo[]>(() => {
    const liveNodes: GlobeNodeInfo[] = [];

    // 1. User's Live GPS Position (if acquired)
    if (myCoords) {
      liveNodes.push({
        id: 'MY-LIVE-LOCATION',
        name: currentUser?.fullName ? `${currentUser.fullName} (My Location)` : 'My Live Location',
        region: myAddress || `${myCoords.lat.toFixed(5)}, ${myCoords.lng.toFixed(5)}`,
        lat: myCoords.lat,
        lng: myCoords.lng,
        status: 'USER',
        detail: myCoords.accuracy
          ? `Live GPS Lock · Accuracy ±${Math.round(myCoords.accuracy)}m`
          : 'Live Device GPS Coordinates',
      });
    }

    // 2. Live Unresolved & Recent SOS Panic Events (real coordinates only)
    (panicEvents || [])
      .filter(
        (p: any) =>
          typeof p.lat === 'number' &&
          typeof p.lng === 'number' &&
          Number.isFinite(p.lat) &&
          Number.isFinite(p.lng) &&
          (p.lat !== 0 || p.lng !== 0)
      )
      .slice(0, 20)
      .forEach((p: any, idx: number) => {
        const isResolved = String(p.status || '').toUpperCase() === 'RESOLVED';
        liveNodes.push({
          id: p.id || `LIVE-SOS-${idx}`,
          name: p.profileName || p.userName || `Live Incident #${idx + 1}`,
          region: `${Number(p.lat).toFixed(4)}, ${Number(p.lng).toFixed(4)}`,
          lat: Number(p.lat),
          lng: Number(p.lng),
          status: isResolved ? 'ACTIVE' : 'ALERT',
          detail: `${isResolved ? 'Resolved' : 'LIVE SOS'} · ${p.status || 'ACTIVE'}${p.orgCode ? ` · ${p.orgCode}` : ''}`,
        });
      });

    // 3. Real Organizations that carry actual GPS coordinates (no fabricated random offsets)
    (organizations || [])
      .filter((org: any) => {
        const lat = Number(org.lat ?? org.latitude);
        const lng = Number(org.lng ?? org.longitude);
        return Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0);
      })
      .slice(0, 25)
      .forEach((org: any) => {
        const lat = Number(org.lat ?? org.latitude);
        const lng = Number(org.lng ?? org.longitude);
        const hasAlert = (panicEvents || []).some(
          (p: any) => p.status !== 'RESOLVED' && (p.orgCode === org.id || p.organizationId === org.id)
        );
        liveNodes.push({
          id: org.id,
          name: org.name || org.id,
          region: `${org.orgCode || org.code || org.id} · ${lat.toFixed(4)}, ${lng.toFixed(4)}`,
          lat,
          lng,
          status: hasAlert ? 'ALERT' : 'ACTIVE',
          detail: `${org.approved === false ? 'Pending Approval' : 'Verified Organization Node'} · ${hasAlert ? 'Active SOS Alert' : 'Live Telemetry Nominal'}`,
        });
      });

    // 4. Live Danger Zones / Reported Hotspots (real coordinates from store)
    (dangerZones || [])
      .filter(
        (z: any) =>
          Number.isFinite(Number(z.lat)) &&
          Number.isFinite(Number(z.lng)) &&
          (Number(z.lat) !== 0 || Number(z.lng) !== 0)
      )
      .slice(0, 12)
      .forEach((z: any, idx: number) => {
        liveNodes.push({
          id: z.id || `HAZARD-${idx}`,
          name: z.name || z.title || `Safety Advisory #${idx + 1}`,
          region: `${Number(z.lat).toFixed(4)}, ${Number(z.lng).toFixed(4)}`,
          lat: Number(z.lat),
          lng: Number(z.lng),
          status: 'HAZARD',
          detail: z.description || `${z.severity || 'Advisory'} · Community Safety Alert`,
        });
      });

    // 5. Core Command HQ Anchor (always available as real operational hub)
    liveNodes.push({
      id: 'SL-HQ-JHB',
      name: 'SafetyLink Core Command HQ',
      region: 'Johannesburg, Gauteng, South Africa',
      lat: -26.2041,
      lng: 28.0473,
      status: 'HQ',
      detail: `Primary Dispatch Core · ${(organizations || []).length} Registered Org(s)`,
    });

    return liveNodes;
  }, [myCoords, myAddress, currentUser?.fullName, organizations, panicEvents, dangerZones]);

  const [selectedNodeId, setSelectedNodeId] = useState<string>('SL-HQ-JHB');
  const selectedNode = useMemo<GlobeNodeInfo>(
    () => nodes.find((n) => n.id === selectedNodeId) || nodes[0],
    [nodes, selectedNodeId]
  );

  const autoRotateRef = useRef(autoRotate);
  const showArcsRef = useRef(showArcs);
  const showSatellitesRef = useRef(showSatellites);
  const cameraGoalRef = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);

  useEffect(() => {
    autoRotateRef.current = autoRotate;
  }, [autoRotate]);

  useEffect(() => {
    showArcsRef.current = showArcs;
  }, [showArcs]);

  useEffect(() => {
    showSatellitesRef.current = showSatellites;
  }, [showSatellites]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key.toLowerCase() === 'h') setDockCollapsed((c) => !c);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const focusLatLng = useCallback((lat: number, lng: number, globeDistance: number, mapZoom: number) => {
    // 3D Globe camera target
    const dir = latLngToVector3(lat, lng, 1).normalize();
    cameraGoalRef.current = {
      pos: dir.multiplyScalar(globeDistance),
      target: new THREE.Vector3(0, 0, 0),
    };
    setAutoRotate(false);

    // Live Map camera target
    setMapFocus((prev) => ({
      lat,
      lng,
      zoom: mapZoom,
      seq: prev.seq + 1,
    }));
  }, []);

  // Reverse geocode user's coordinates gently for readable street/suburb name (non-Google open service)
  const lookupReadablePlace = useCallback(async (lat: number, lng: number) => {
    try {
      const resp = await fetch(
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lng)}&localityLanguage=en`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (!resp.ok) return;
      const data: any = await resp.json();
      const parts = [data.locality || data.city, data.principalSubdivision, data.countryName].filter(Boolean);
      if (parts.length > 0) {
        setMyAddress(parts.join(', '));
      }
    } catch {
      // Coordinates remain displayed cleanly
    }
  }, []);

  /** Jump straight to the user's real live GPS coordinates (works in BOTH Live Map & 3D Globe!) */
  const handleJumpToMyLocation = useCallback(() => {
    setLocationNotice(null);
    setActivePreset('me');

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      if (myCoords) {
        setSelectedNodeId('MY-LIVE-LOCATION');
        focusLatLng(myCoords.lat, myCoords.lng, 5.2, 16);
      } else {
        setLocationNotice('Geolocation is not supported on this browser.');
      }
      return;
    }

    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const accuracy = pos.coords.accuracy;
        setLocating(false);
        setMyCoords({ lat, lng, accuracy });
        useAppStore.setState({ userLocation: { lat, lng } });
        setSelectedNodeId('MY-LIVE-LOCATION');
        focusLatLng(lat, lng, 5.2, 16);
        void lookupReadablePlace(lat, lng);
      },
      (err) => {
        setLocating(false);
        if (myCoords) {
          setSelectedNodeId('MY-LIVE-LOCATION');
          focusLatLng(myCoords.lat, myCoords.lng, 5.2, 15);
          setLocationNotice('Using last known GPS position (live GPS timed out or blocked).');
        } else {
          setLocationNotice(
            err.code === 1
              ? 'Location access denied. Allow location permission in your browser to jump to your position.'
              : 'Unable to acquire live GPS signal right now. Please try again.'
          );
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );
  }, [focusLatLng, lookupReadablePlace, myCoords]);

  const applyPreset = (preset: GlobeRegionPreset) => {
    setLocationNotice(null);
    if (preset === 'me') {
      handleJumpToMyLocation();
      return;
    }
    setActivePreset(preset);
    if (preset === 'sa') {
      setSelectedNodeId('SL-HQ-JHB');
      focusLatLng(-26.2041, 28.0473, 6.2, 6);
    } else if (preset === 'global') {
      cameraGoalRef.current = {
        pos: new THREE.Vector3(0, 3.2, 10.6),
        target: new THREE.Vector3(0, 0, 0),
      };
      setAutoRotate(true);
      setMapFocus((prev) => ({ lat: -15, lng: 24, zoom: 3, seq: prev.seq + 1 }));
    } else if (preset === 'alerts') {
      const alertNode = nodes.find((n) => n.status === 'ALERT') || nodes.find((n) => n.status === 'HAZARD') || nodes[0];
      setSelectedNodeId(alertNode.id);
      focusLatLng(alertNode.lat, alertNode.lng, 5.4, 14);
    }
  };

  // Mount Three.js 3D Globe only when viewMode === '3d-globe'
  useEffect(() => {
    const container = mountRef.current;
    if (viewMode !== '3d-globe' || !container || !webglSupported) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x040914);
    scene.fog = new THREE.FogExp2(0x040914, 0.025);

    const width = Math.max(container.clientWidth || 720, 1);
    const height = Math.max(container.clientHeight || 480, 1);

    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 120);
    const focusLat = myCoords?.lat ?? -26.2041;
    const focusLng = myCoords?.lng ?? 28.0473;
    const initCam = latLngToVector3(focusLat, focusLng, 6.4);
    camera.position.copy(initCam);

    const { renderer, isSoftwareGl, envRenderTarget, maxAnisotropy } = createStudioRenderer(container, scene, {
      exposure: 1.15,
    });
    setupStudioLights(scene, isSoftwareGl, {
      shadowExtent: 10,
      keyPosition: [10, 8, 12],
      keyIntensity: 2.1,
      hemiIntensity: 0.95,
      useSoftbox: false,
    });

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 0, 0);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.minDistance = 4.0;
    controls.maxDistance = 15;
    controls.addEventListener('start', () => {
      cameraGoalRef.current = null;
    });

    const brushedMap = createBrushedMetalRoughnessMap(maxAnisotropy);
    const globeTex = createGlobeLandTexture(maxAnisotropy);

    const GLOBE_RADIUS = 2.65;
    const globeGroup = new THREE.Group();
    scene.add(globeGroup);

    const earthGeo = new THREE.SphereGeometry(GLOBE_RADIUS, 64, 48);
    const earthMat = new THREE.MeshStandardMaterial({
      map: globeTex,
      roughness: 0.62,
      metalness: 0.18,
    });
    const earthMesh = new THREE.Mesh(earthGeo, earthMat);
    globeGroup.add(earthMesh);

    const atmoMesh = new THREE.Mesh(
      new THREE.SphereGeometry(GLOBE_RADIUS * 1.045, 48, 36),
      new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.12,
        side: THREE.BackSide,
        depthWrite: false,
      })
    );
    globeGroup.add(atmoMesh);

    const eqRing = new THREE.Mesh(
      new THREE.TorusGeometry(GLOBE_RADIUS * 1.18, 0.008, 8, 96).rotateX(Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0.25 })
    );
    globeGroup.add(eqRing);

    const dotCount = 180;
    const dotGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.02, 6);
    const dotMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.5 });
    const dotInstances = new THREE.InstancedMesh(dotGeo, dotMat, dotCount);
    const _dummy = new THREE.Object3D();
    const _up = new THREE.Vector3(0, 1, 0);
    const _pos = new THREE.Vector3();
    const _norm = new THREE.Vector3();

    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < dotCount; i++) {
      const y = 1 - (i / (dotCount - 1)) * 2;
      const r = Math.sqrt(1 - y * y);
      const theta = goldenAngle * i;
      _norm.set(Math.cos(theta) * r, y, Math.sin(theta) * r).normalize();
      _pos.copy(_norm).multiplyScalar(GLOBE_RADIUS + 0.012);
      _dummy.position.copy(_pos);
      _dummy.quaternion.setFromUnitVectors(_up, _norm);
      _dummy.scale.setScalar(1);
      _dummy.updateMatrix();
      dotInstances.setMatrixAt(i, _dummy.matrix);
    }
    dotInstances.instanceMatrix.needsUpdate = true;
    dotInstances.computeBoundingSphere();
    globeGroup.add(dotInstances);

    const clickableNodes: THREE.Object3D[] = [];
    const hqNode = nodes.find((n) => n.status === 'HQ') || nodes[0];
    const hqPos = latLngToVector3(hqNode.lat, hqNode.lng, GLOBE_RADIUS);

    const arcsGroup = new THREE.Group();
    const arcTravelers: Array<{ mesh: THREE.Mesh; curve: THREE.QuadraticBezierCurve3; speed: number; offset: number }> = [];

    nodes.forEach((node, idx) => {
      const surfacePos = latLngToVector3(node.lat, node.lng, GLOBE_RADIUS);
      const normal = surfacePos.clone().normalize();
      const colorHex =
        node.status === 'ALERT'
          ? 0xef4444
          : node.status === 'USER'
          ? 0x38bdf8
          : node.status === 'HAZARD'
          ? 0xf97316
          : node.status === 'HQ'
          ? 0xf59e0b
          : 0x10b981;
      const towerH = node.status === 'ALERT' ? 0.44 : node.status === 'USER' ? 0.4 : node.status === 'HQ' ? 0.34 : 0.24;

      const towerGroup = new THREE.Group();
      towerGroup.position.copy(surfacePos);
      towerGroup.quaternion.setFromUnitVectors(_up, normal);

      const baseRing = new THREE.Mesh(
        new THREE.TorusGeometry(0.085, 0.014, 8, 24).rotateX(Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: colorHex })
      );
      baseRing.position.y = 0.01;
      const spire = new THREE.Mesh(
        new THREE.CylinderGeometry(0.015, 0.032, towerH, 8),
        new THREE.MeshStandardMaterial({
          color: colorHex,
          emissive: new THREE.Color(colorHex),
          emissiveIntensity: 1.5,
          roughness: 0.25,
        })
      );
      spire.position.y = towerH / 2;
      const tip = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.055, 0),
        new THREE.MeshStandardMaterial({
          color: 0xffffff,
          emissive: new THREE.Color(colorHex),
          emissiveIntensity: 2.3,
        })
      );
      tip.position.y = towerH + 0.05;

      const hitProxy = new THREE.Mesh(
        new THREE.SphereGeometry(0.18, 10, 10),
        new THREE.MeshBasicMaterial({ visible: false })
      );
      hitProxy.position.y = towerH * 0.6;
      hitProxy.userData.nodeInfo = node;
      hitProxy.layers.enable(1);
      clickableNodes.push(hitProxy);

      towerGroup.add(baseRing, spire, tip, hitProxy);
      globeGroup.add(towerGroup);

      if (node.id !== hqNode.id && surfacePos.distanceTo(hqPos) > 0.04) {
        const mid = hqPos.clone().add(surfacePos).multiplyScalar(0.5);
        const arcLift = GLOBE_RADIUS + Math.min(hqPos.distanceTo(surfacePos) * 0.38, 1.45);
        mid.normalize().multiplyScalar(arcLift);
        const curve = new THREE.QuadraticBezierCurve3(hqPos, mid, surfacePos);
        const tube = new THREE.Mesh(
          new THREE.TubeGeometry(curve, 32, 0.012, 6, false),
          new THREE.MeshBasicMaterial({
            color: node.status === 'ALERT' ? 0xef4444 : node.status === 'USER' ? 0x38bdf8 : 0x10b981,
            transparent: true,
            opacity: node.status === 'ALERT' ? 0.8 : 0.45,
          })
        );
        arcsGroup.add(tube);

        const orb = new THREE.Mesh(
          new THREE.SphereGeometry(0.042, 10, 10),
          new THREE.MeshStandardMaterial({
            color: 0xffffff,
            emissive: new THREE.Color(node.status === 'ALERT' ? 0xef4444 : 0x38bdf8),
            emissiveIntensity: 2.4,
          })
        );
        arcsGroup.add(orb);
        arcTravelers.push({ mesh: orb, curve, speed: node.status === 'ALERT' ? 0.48 : 0.24, offset: idx * 0.19 });
      }
    });
    globeGroup.add(arcsGroup);

    const satGroup = new THREE.Group();
    const satellites: Array<{ pivot: THREE.Group; sat: THREE.Group; speed: number; radius: number; phase: number }> = [];
    [
      { tiltX: 0.42, tiltZ: 0.2, speed: 0.34, radius: 3.45, phase: 0 },
      { tiltX: -0.58, tiltZ: 0.48, speed: 0.28, radius: 3.68, phase: 2.1 },
      { tiltX: 0.95, tiltZ: -0.35, speed: 0.24, radius: 3.85, phase: 4.2 },
    ].forEach((cfg) => {
      const pivot = new THREE.Group();
      pivot.rotation.set(cfg.tiltX, 0, cfg.tiltZ);
      const orbitPath = new THREE.Mesh(
        new THREE.TorusGeometry(cfg.radius, 0.006, 6, 96).rotateX(Math.PI / 2),
        new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.2 })
      );
      pivot.add(orbitPath);
      const sat = createLeoSatellite(brushedMap);
      pivot.add(sat);
      satGroup.add(pivot);
      satellites.push({ pivot, sat, speed: cfg.speed, radius: cfg.radius, phase: cfg.phase });
    });
    scene.add(satGroup);

    const starCount = 320;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i++) {
      const r = 24 + (i % 15) * 1.4;
      const theta = i * 2.39996;
      const phi = Math.acos(1 - (2 * (i + 0.5)) / starCount);
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.cos(phi);
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    const stars = new THREE.Points(
      starGeo,
      new THREE.PointsMaterial({ color: 0x94a3b8, size: 0.14, sizeAttenuation: true })
    );
    scene.add(stars);

    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };

    const onPointerDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
    };
    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(clickableNodes, false);
      if (hits.length > 0) {
        const info = hits[0].object.userData.nodeInfo as GlobeNodeInfo | undefined;
        if (info) {
          setSelectedNodeId(info.id);
          const worldDir = new THREE.Vector3();
          hits[0].object.getWorldPosition(worldDir).normalize();
          cameraGoalRef.current = {
            pos: worldDir.multiplyScalar(5.8),
            target: new THREE.Vector3(0, 0, 0),
          };
          setAutoRotate(false);
        }
      }
    };
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    const resizeObserver = new ResizeObserver(() => {
      const w = Math.max(container.clientWidth || 1, 1);
      const h = Math.max(container.clientHeight || 1, 1);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    const _arcPt = new THREE.Vector3();

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    const loop = createPacedLoop(renderer, isSoftwareGl);
    loop.start((delta, elapsed) => {
      if (autoRotateRef.current && !cameraGoalRef.current) {
        globeGroup.rotation.y += delta * 0.12;
      }

      arcsGroup.visible = showArcsRef.current;
      satGroup.visible = showSatellitesRef.current;

      if (arcsGroup.visible) {
        arcTravelers.forEach((tr) => {
          const t = (elapsed * tr.speed + tr.offset) % 1;
          tr.curve.getPointAt(t, _arcPt);
          tr.mesh.position.copy(_arcPt);
        });
      }

      if (satGroup.visible) {
        satellites.forEach((s) => {
          const a = elapsed * s.speed + s.phase;
          s.sat.position.set(Math.cos(a) * s.radius, 0, Math.sin(a) * s.radius);
          s.sat.rotation.y = -a;
        });
      }

      const goal = cameraGoalRef.current;
      if (goal) {
        globeGroup.rotation.y = THREE.MathUtils.damp(globeGroup.rotation.y, 0, 6, delta);
        const alpha = 1 - Math.exp(-5.5 * delta);
        camera.position.lerp(goal.pos, alpha);
        controls.target.lerp(goal.target, alpha);
        if (camera.position.distanceTo(goal.pos) < 0.05 && Math.abs(globeGroup.rotation.y) < 0.02) {
          cameraGoalRef.current = null;
        }
      }

      controls.update();
      renderer.render(scene, camera);
    });

    return () => {
      loop.stop();
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      disposeSceneHierarchy(scene, renderer, envRenderTarget);
    };
  }, [viewMode, nodes, webglSupported, myCoords?.lat, myCoords?.lng]);

  const alertCount = nodes.filter((n) => n.status === 'ALERT').length;
  const useGoogleMap = Boolean(GMAPS_KEY) && !googleQuotaHit;

  const pinColor = (status: GlobeNodeInfo['status']) =>
    status === 'ALERT'
      ? '#ef4444'
      : status === 'USER'
      ? '#0ea5e9'
      : status === 'HAZARD'
      ? '#f97316'
      : status === 'HQ'
      ? '#f59e0b'
      : '#10b981';

  return (
    <div
      className={`relative w-full ${heightClass} rounded-2xl overflow-hidden bg-[#040914] border border-slate-800 select-none`}
      data-testid="three-command-globe-scene"
    >
      {/* VIEW 1: LIVE SATELLITE / HYBRID / STREET MAP */}
      {viewMode === 'live-map' ? (
        <div className="absolute inset-0 w-full h-full">
          {useGoogleMap ? (
            <APIProvider apiKey={GMAPS_KEY} language="en" region="ZA">
              <GoogleMap
                mapId="DEMO_MAP_ID"
                internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                mapTypeId={mapStyle}
                defaultZoom={mapFocus.zoom}
                defaultCenter={{ lat: mapFocus.lat, lng: mapFocus.lng }}
                tilt={45}
                gestureHandling="greedy"
                disableDefaultUI={false}
                style={{ width: '100%', height: '100%' }}
              >
                <GoogleMapCameraAndTraffic
                  targetLat={mapFocus.lat}
                  targetLng={mapFocus.lng}
                  targetZoom={mapFocus.zoom}
                  focusSeq={mapFocus.seq}
                  showTraffic={showTraffic}
                />
                {nodes.map((node) => (
                  <AdvancedMarker
                    key={node.id}
                    position={{ lat: node.lat, lng: node.lng }}
                    title={node.name}
                    onClick={() => {
                      setSelectedNodeId(node.id);
                      focusLatLng(node.lat, node.lng, 5.4, 15);
                    }}
                  >
                    <Pin
                      background={pinColor(node.status)}
                      borderColor="#ffffff"
                      glyphColor="#ffffff"
                      scale={node.status === 'USER' || node.status === 'ALERT' ? 1.15 : 0.95}
                    />
                  </AdvancedMarker>
                ))}
              </GoogleMap>
            </APIProvider>
          ) : (
            <MapContainer
              center={[mapFocus.lat, mapFocus.lng]}
              zoom={mapFocus.zoom}
              style={{ width: '100%', height: '100%' }}
              className="z-0"
            >
              <LeafletFlyController
                targetLat={mapFocus.lat}
                targetLng={mapFocus.lng}
                targetZoom={mapFocus.zoom}
                focusSeq={mapFocus.seq}
              />
              {mapStyle === 'roadmap' ? (
                <TileLayer
                  attribution="&copy; OpenStreetMap contributors"
                  url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                />
              ) : (
                <TileLayer
                  attribution="Imagery &copy; Esri"
                  url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
                />
              )}
              {nodes.map((node) => (
                <CircleMarker
                  key={node.id}
                  center={[node.lat, node.lng]}
                  radius={node.status === 'USER' || node.status === 'ALERT' ? 10 : 8}
                  eventHandlers={{
                    click: () => {
                      setSelectedNodeId(node.id);
                      focusLatLng(node.lat, node.lng, 5.4, 15);
                    },
                  }}
                  pathOptions={{
                    color: '#ffffff',
                    weight: 2,
                    fillColor: pinColor(node.status),
                    fillOpacity: 0.92,
                  }}
                >
                  <Popup>
                    <div className="text-xs font-sans">
                      <strong>{node.name}</strong>
                      <div className="text-slate-600">{node.region}</div>
                      <div className="mt-0.5">{node.detail}</div>
                    </div>
                  </Popup>
                </CircleMarker>
              ))}
            </MapContainer>
          )}
        </div>
      ) : webglSupported ? (
        /* VIEW 2: 3D ORBITAL COMMAND GLOBE (LIVE DATA) */
        <div ref={mountRef} className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing" />
      ) : (
        <div className="absolute inset-0 flex items-center justify-center p-6 text-center bg-slate-950">
          <p className="text-xs font-mono text-slate-400">
            3D WebGL Globe unavailable on this device — switch to Live Map view below.
          </p>
        </div>
      )}

      {/* Minimal Top-Left Selected Live Node Telemetry Card */}
      <div
        className="absolute top-3 left-3 z-20 max-w-xs sm:max-w-sm rounded-xl px-3.5 py-2.5 border border-slate-700/80"
        style={{ backgroundColor: 'rgba(4, 9, 20, 0.92)' }}
      >
        <div className="flex items-center gap-2">
          <span
            className="inline-block w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: pinColor(selectedNode.status) }}
          />
          <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-amber-400">
            {viewMode === 'live-map' ? 'LIVE MAP' : '3D GLOBE'} · {nodes.length} LIVE NODE{nodes.length === 1 ? '' : 'S'} · {alertCount} ALERT{alertCount === 1 ? '' : 'S'}
          </span>
        </div>
        <div className="text-xs font-bold text-white mt-1 truncate">{selectedNode.name}</div>
        <div className="text-[10px] font-mono text-sky-400 truncate">{selectedNode.region}</div>
        <div className="text-[10px] text-slate-400 mt-0.5 leading-snug">{selectedNode.detail}</div>

        <div className="mt-2 flex items-center gap-2 flex-wrap">
          {viewMode === '3d-globe' && (
            <button
              type="button"
              onClick={() => {
                setViewMode('live-map');
                focusLatLng(selectedNode.lat, selectedNode.lng, 5.4, 15);
              }}
              className="px-2 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-[9.5px] font-mono font-bold text-emerald-300 uppercase inline-flex items-center gap-1 cursor-pointer"
            >
              <MapIcon className="w-3 h-3" />
              <span>Inspect on Live Map</span>
            </button>
          )}
          <a
            href={`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${selectedNode.lat},${selectedNode.lng}`}
            target="_blank"
            rel="noopener noreferrer"
            className="px-2 py-1 rounded bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-[9.5px] font-mono font-bold text-slate-200 uppercase inline-flex items-center gap-1"
          >
            <ExternalLink className="w-2.5 h-2.5" />
            <span>Street View</span>
          </a>
          <a
            href={`https://www.google.com/maps/dir/?api=1&destination=${selectedNode.lat},${selectedNode.lng}`}
            target="_blank"
            rel="noopener noreferrer"
            className="px-2 py-1 rounded bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-[9.5px] font-mono font-bold text-sky-300 uppercase inline-flex items-center gap-1"
          >
            <Navigation className="w-2.5 h-2.5" />
            <span>Navigate</span>
          </a>
        </div>

        {locationNotice && (
          <div className="mt-2 px-2 py-1.5 rounded-lg bg-amber-950/70 border border-amber-500/40 text-[10px] text-amber-200 flex items-center gap-1.5">
            <AlertTriangle className="w-3 h-3 shrink-0 text-amber-400" />
            <span>{locationNotice}</span>
          </div>
        )}
      </div>

      {/* Collapsible Unified Bottom Control Dock */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 w-[94%] max-w-[900px] flex flex-col items-center pointer-events-none">
        <button
          type="button"
          onClick={() => setDockCollapsed((c) => !c)}
          className="pointer-events-auto mb-1.5 px-3 py-1 rounded-t-lg rounded-b-md border border-slate-700/80 text-[10px] font-mono font-bold uppercase tracking-wider text-slate-300 hover:text-white flex items-center gap-1.5 cursor-pointer"
          style={{ backgroundColor: 'rgba(4, 9, 20, 0.93)' }}
        >
          {dockCollapsed ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          <span>{dockCollapsed ? 'Show Map & Globe Controls (H)' : 'Hide Controls (H)'}</span>
        </button>

        {!dockCollapsed && (
          <div
            className="pointer-events-auto w-full rounded-xl border border-slate-700/80 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2"
            style={{ backgroundColor: 'rgba(4, 9, 20, 0.94)' }}
          >
            {/* View Mode Toggle (Live Map vs 3D Globe) + Prominent My Location Button */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <div className="inline-flex rounded-lg bg-slate-900 border border-slate-700/80 p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('live-map')}
                  className={`px-2.5 py-1 rounded text-[10px] font-mono font-bold uppercase flex items-center gap-1 cursor-pointer transition-colors ${
                    viewMode === 'live-map'
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <MapIcon className="w-3 h-3" />
                  <span>Live Map</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('3d-globe')}
                  className={`px-2.5 py-1 rounded text-[10px] font-mono font-bold uppercase flex items-center gap-1 cursor-pointer transition-colors ${
                    viewMode === '3d-globe'
                      ? 'bg-amber-600 text-white'
                      : 'text-slate-300 hover:text-white'
                  }`}
                >
                  <Globe className="w-3 h-3" />
                  <span>3D Globe</span>
                </button>
              </div>

              {/* Dedicated My Location Jump Button */}
              <button
                type="button"
                onClick={handleJumpToMyLocation}
                disabled={locating}
                className={`px-3 py-1.5 rounded-lg text-[10px] font-mono font-bold uppercase flex items-center gap-1.5 transition-colors cursor-pointer border ${
                  activePreset === 'me' && myCoords
                    ? 'bg-sky-600 border-sky-400 text-white'
                    : 'bg-sky-950/80 hover:bg-sky-800/80 border-sky-500/50 text-sky-200'
                }`}
                title="Jump to your live GPS location"
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>{locating ? 'Locating...' : 'My Location'}</span>
              </button>
            </div>

            {/* Quick Focus Presets */}
            <div className="flex items-center gap-1 flex-wrap">
              {(
                [
                  ['sa', 'Command HQ'],
                  ['alerts', `Alerts (${alertCount})`],
                  ['global', 'Global'],
                ] as Array<[GlobeRegionPreset, string]>
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => applyPreset(key)}
                  className={`px-2.5 py-1 rounded text-[10px] font-mono font-bold uppercase transition-colors cursor-pointer ${
                    activePreset === key
                      ? key === 'alerts'
                        ? 'bg-red-600 text-white'
                        : 'bg-amber-600 text-white'
                      : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {/* Mode-Specific Layers */}
            {viewMode === 'live-map' ? (
              <div className="flex items-center gap-1 flex-wrap">
                <Layers className="w-3 h-3 text-slate-400 mr-0.5" />
                {(
                  [
                    ['hybrid', 'Satellite'],
                    ['roadmap', 'Streets'],
                  ] as Array<[LiveMapStyle, string]>
                ).map(([styleKey, label]) => (
                  <button
                    key={styleKey}
                    type="button"
                    onClick={() => setMapStyle(styleKey)}
                    className={`px-2 py-1 rounded text-[10px] font-mono font-bold uppercase cursor-pointer ${
                      mapStyle === styleKey
                        ? 'bg-emerald-900/80 border border-emerald-500/50 text-emerald-300'
                        : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
                {useGoogleMap && (
                  <button
                    type="button"
                    onClick={() => setShowTraffic((v) => !v)}
                    className={`px-2 py-1 rounded text-[10px] font-mono font-bold uppercase cursor-pointer ${
                      showTraffic
                        ? 'bg-amber-900/70 border border-amber-500/50 text-amber-300'
                        : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Traffic
                  </button>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-1 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowArcs((v) => !v)}
                  className={`px-2 py-1 rounded text-[10px] font-mono font-bold uppercase flex items-center gap-1 cursor-pointer ${
                    showArcs
                      ? 'bg-sky-900/70 border border-sky-500/50 text-sky-300'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  <Radio className="w-3 h-3" />
                  <span>Arcs</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowSatellites((v) => !v)}
                  className={`px-2 py-1 rounded text-[10px] font-mono font-bold uppercase flex items-center gap-1 cursor-pointer ${
                    showSatellites
                      ? 'bg-emerald-900/70 border border-emerald-500/50 text-emerald-300'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  <Satellite className="w-3 h-3" />
                  <span>Satellites</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAutoRotate((v) => !v)}
                  className={`px-2 py-1 rounded text-[10px] font-mono font-bold uppercase flex items-center gap-1 cursor-pointer ${
                    autoRotate
                      ? 'bg-amber-900/70 border border-amber-500/50 text-amber-300'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  <Orbit className="w-3 h-3" />
                  <span>Orbit</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default CommandGlobe3DScene;
