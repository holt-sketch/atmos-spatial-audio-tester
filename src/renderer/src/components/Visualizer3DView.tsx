import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  DEFAULT_ROOM,
  LISTENER_POS,
  SPEAKERS_714,
  SPEAKER_IDS,
  type SpeakerId,
  type Vec3
} from '@shared/speakers';
import {
  SCENE_MAP,
  SPATIAL_SCENES,
  evaluateSceneFrame,
  type SpatialSceneId
} from '@shared/scenes';
import { vbapPanner, type SpeakerGainMap } from '@shared/vbap';
import type { ChannelMap } from '@shared/routing';
import type { TestSignalType } from '@shared/dsp';

interface Visualizer3DViewProps {
  isPlaying: boolean;
  activeScene: SpatialSceneId;
  manualSignal: TestSignalType;
  channelMap: ChannelMap;
  liveGains: SpeakerGainMap;
  onStartSpatial: (gains: SpeakerGainMap, signal: TestSignalType, scene: SpatialSceneId) => void;
  onUpdateGains: (gains: SpeakerGainMap) => void;
  onSelectScene: (scene: SpatialSceneId, initialGains: SpeakerGainMap) => void;
  onChangeManualSignal: (signal: TestSignalType) => void;
  onStop: () => void;
}

interface SpeakerVisualRef {
  id: SpeakerId;
  glowMat: THREE.MeshStandardMaterial;
  haloMesh: THREE.Mesh;
  labelSprite: THREE.Sprite;
  isOverhead: boolean;
}

function createLabelTexture(text: string, isOverhead: boolean, unrouted: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 160;
  canvas.height = 56;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'rgba(10, 12, 16, 0.88)';
  ctx.fillRect(2, 2, 156, 52);
  ctx.strokeStyle = unrouted ? '#e5484d' : isOverhead ? '#6ec8ff' : '#ffad3b';
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, 156, 52);
  ctx.fillStyle = unrouted ? '#ff9da0' : isOverhead ? '#b3e3ff' : '#f4f6fa';
  ctx.font = '600 26px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 80, 29);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

function clampToRoom(pos: Vec3): Vec3 {
  const halfW = DEFAULT_ROOM.width / 2 - 0.24;
  const halfD = DEFAULT_ROOM.depth / 2 - 0.24;
  return {
    x: Math.max(-halfW, Math.min(halfW, pos.x)),
    y: Math.max(0.25, Math.min(DEFAULT_ROOM.height - 0.14, pos.y)),
    z: Math.max(-halfD, Math.min(halfD, pos.z))
  };
}

export const Visualizer3DView: React.FC<Visualizer3DViewProps> = ({
  isPlaying,
  activeScene,
  manualSignal,
  channelMap,
  liveGains,
  onStartSpatial,
  onUpdateGains,
  onSelectScene,
  onChangeManualSignal,
  onStop
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);

  const [sourcePos, setSourcePos] = useState<Vec3>({ x: 0, y: 1.1, z: -1.75 });
  const [lfeSend, setLfeSend] = useState<number>(0.25);
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [showRings, setShowRings] = useState<boolean>(true);
  const [xrayWalls, setXrayWalls] = useState<boolean>(false);

  // Refs synced into the Three.js animation loop without re-creating the scene
  const sourcePosRef = useRef<Vec3>(sourcePos);
  const lfeSendRef = useRef<number>(lfeSend);
  const isPlayingRef = useRef<boolean>(isPlaying);
  const activeSceneRef = useRef<SpatialSceneId>(activeScene);
  const showLabelsRef = useRef<boolean>(showLabels);
  const showRingsRef = useRef<boolean>(showRings);
  const xrayWallsRef = useRef<boolean>(xrayWalls);
  const liveGainsRef = useRef<SpeakerGainMap>(liveGains);
  const onUpdateGainsRef = useRef(onUpdateGains);

  sourcePosRef.current = sourcePos;
  lfeSendRef.current = lfeSend;
  isPlayingRef.current = isPlaying;
  activeSceneRef.current = activeScene;
  showLabelsRef.current = showLabels;
  showRingsRef.current = showRings;
  xrayWallsRef.current = xrayWalls;
  liveGainsRef.current = liveGains;
  onUpdateGainsRef.current = onUpdateGains;

  // Camera action refs exposed to buttons & keyboard shortcuts (C, R)
  const cameraActionsRef = useRef<{
    reset: () => void;
    rotate90: () => void;
    listenerView: () => void;
    topView: () => void;
  }>({
    reset: () => {},
    rotate90: () => {},
    listenerView: () => {},
    topView: () => {}
  });

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#090b0f');

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 600;

    const camera = new THREE.PerspectiveCamera(46, width / height, 0.1, 40);
    camera.position.set(4.8, 3.8, 5.2);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setSize(width, height);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.target.set(0, 1.15, 0);
    controls.minDistance = 1.4;
    controls.maxDistance = 13.0;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.update();

    // Restrained realistic studio lighting (clear architectural visibility)
    const hemiLight = new THREE.HemisphereLight('#d6e2f5', '#232834', 1.15);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#fff3e2', 1.35);
    keyLight.position.set(2.8, 4.8, 3.2);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight('#8ab0e0', 0.65);
    fillLight.position.set(-3.5, 2.8, -2.5);
    scene.add(fillLight);

    // Room dimensions: 6.0 x 6.0 x 2.8m
    const W = DEFAULT_ROOM.width;
    const D = DEFAULT_ROOM.depth;
    const H = DEFAULT_ROOM.height;

    // Floor & acoustic meter grid
    const floorMat = new THREE.MeshStandardMaterial({
      color: '#151922',
      roughness: 0.85,
      metalness: 0.1
    });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(W, 12, '#343d4f', '#202634');
    grid.position.y = 0.005;
    scene.add(grid);

    // Walls & Ceiling: FrontSide faces inward, so looking from outside automatically
    // cuts away the nearest walls while keeping far walls solid (X-ray fades far walls too)
    const wallMat = new THREE.MeshStandardMaterial({
      color: '#181d27',
      roughness: 0.88,
      metalness: 0.08,
      side: THREE.FrontSide,
      transparent: true,
      opacity: 0.94
    });

    const wallMeshes: THREE.Mesh[] = [];
    const addWall = (w: number, h: number, pos: [number, number, number], rot: [number, number, number]) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), wallMat);
      m.position.set(...pos);
      m.rotation.set(...rot);
      scene.add(m);
      wallMeshes.push(m);
    };

    // Front wall (-Z), Rear wall (+Z), Left (-X), Right (+X), Ceiling (+Y)
    addWall(W, H, [0, H / 2, -D / 2], [0, 0, 0]);
    addWall(W, H, [0, H / 2, D / 2], [0, Math.PI, 0]);
    addWall(D, H, [-W / 2, H / 2, 0], [0, Math.PI / 2, 0]);
    addWall(D, H, [W / 2, H / 2, 0], [0, -Math.PI / 2, 0]);
    addWall(W, D, [0, H, 0], [Math.PI / 2, 0, 0]);

    // Room wireframe bounding box for architectural precision
    const boxEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(W, H, D));
    const roomWire = new THREE.LineSegments(
      boxEdges,
      new THREE.LineBasicMaterial({ color: '#2b3240' })
    );
    roomWire.position.set(0, H / 2, 0);
    scene.add(roomWire);

    // Reference Cinema TV / Display on Front Wall
    const tvFrame = new THREE.Mesh(
      new THREE.BoxGeometry(2.1, 1.18, 0.06),
      new THREE.MeshStandardMaterial({ color: '#0c0e12', roughness: 0.4, metalness: 0.6 })
    );
    tvFrame.position.set(0, 1.38, -D / 2 + 0.05);
    scene.add(tvFrame);

    const tvScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(2.02, 1.1),
      new THREE.MeshStandardMaterial({
        color: '#090c12',
        emissive: '#141b28',
        emissiveIntensity: 0.45,
        roughness: 0.18,
        metalness: 0.2
      })
    );
    tvScreen.position.set(0, 1.38, -D / 2 + 0.085);
    scene.add(tvScreen);

    // Reference Listening Seat at Center (0, 0, 0)
    const seatGroup = new THREE.Group();
    const leatherMat = new THREE.MeshStandardMaterial({ color: '#1b1f28', roughness: 0.65, metalness: 0.1 });
    const seatBase = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.44, 0.78), leatherMat);
    seatBase.position.set(0, 0.22, 0.06);
    seatBase.castShadow = true;
    seatGroup.add(seatBase);

    const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.68, 0.18), leatherMat);
    seatBack.position.set(0, 0.72, 0.38);
    seatBack.rotation.x = -0.14;
    seatBack.castShadow = true;
    seatGroup.add(seatBack);

    const armL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.34, 0.78), leatherMat);
    armL.position.set(-0.48, 0.42, 0.06);
    seatGroup.add(armL);

    const armR = armL.clone();
    armR.position.x = 0.48;
    seatGroup.add(armR);

    // Subtle listener ear-height marker (1.1 m)
    const earRing = new THREE.Mesh(
      new THREE.RingGeometry(0.11, 0.14, 24),
      new THREE.MeshBasicMaterial({ color: '#ffad3b', side: THREE.DoubleSide, transparent: true, opacity: 0.5 })
    );
    earRing.rotation.x = -Math.PI / 2;
    earRing.position.set(0, LISTENER_POS.y, 0);
    seatGroup.add(earRing);
    scene.add(seatGroup);

    // Build Realistic 3D Speaker Enclosures for all 12 channels
    const speakerVisuals: SpeakerVisualRef[] = [];
    const listenerTarget = new THREE.Vector3(LISTENER_POS.x, LISTENER_POS.y, LISTENER_POS.z);

    for (const sp of SPEAKERS_714) {
      const group = new THREE.Group();
      group.position.set(sp.position.x, sp.position.y, sp.position.z);

      const isOverhead = sp.layer === 'overhead';
      const isLfe = sp.layer === 'lfe';
      const unrouted = channelMap[sp.id] === null;

      const cabMat = new THREE.MeshStandardMaterial({
        color: '#171b23',
        roughness: 0.55,
        metalness: 0.35
      });

      const accentColor = isOverhead ? '#6ec8ff' : '#ffad3b';
      const glowMat = new THREE.MeshStandardMaterial({
        color: '#1c212b',
        emissive: new THREE.Color(accentColor),
        emissiveIntensity: 0.05,
        roughness: 0.35,
        metalness: 0.5
      });

      if (isOverhead) {
        // Flush architectural angled ceiling enclosure
        const housing = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.07, 24), cabMat);
        housing.rotation.x = Math.PI / 2;
        group.add(housing);

        const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.06, 0.04, 24), glowMat);
        cone.rotation.x = Math.PI / 2;
        cone.position.z = 0.03;
        group.add(cone);

        group.lookAt(listenerTarget);
      } else if (isLfe) {
        // Sealed 12" Reference Subwoofer Cabinet
        const subCab = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.48, 0.48), cabMat);
        subCab.castShadow = true;
        group.add(subCab);

        const subCone = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.12, 0.04, 28), glowMat);
        subCone.rotation.x = Math.PI / 2;
        subCone.position.z = 0.24;
        group.add(subCone);

        group.lookAt(new THREE.Vector3(0, sp.position.y, 0));
      } else {
        // Reference Studio Monitor / Tower Cabinet + Woofer + Waveguide Tweeter + Stand
        const cabinet = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.44, 0.28), cabMat);
        cabinet.castShadow = true;
        group.add(cabinet);

        const woofer = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.045, 0.03, 24), glowMat);
        woofer.rotation.x = Math.PI / 2;
        woofer.position.set(0, -0.06, 0.14);
        group.add(woofer);

        const tweeter = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.025, 0.025, 20), glowMat);
        tweeter.rotation.x = Math.PI / 2;
        tweeter.position.set(0, 0.12, 0.14);
        group.add(tweeter);

        // Floor stand down to y=0
        const standHeight = sp.position.y - 0.22;
        if (standHeight > 0.1) {
          const stand = new THREE.Mesh(
            new THREE.CylinderGeometry(0.025, 0.032, standHeight, 12),
            new THREE.MeshStandardMaterial({ color: '#101319', metalness: 0.6, roughness: 0.4 })
          );
          stand.position.set(0, -(0.22 + standHeight / 2), 0);
          group.add(stand);
        }

        group.lookAt(listenerTarget);
      }

      // Proportional acoustic glow halo
      const haloMesh = new THREE.Mesh(
        new THREE.SphereGeometry(isLfe ? 0.38 : 0.26, 20, 20),
        new THREE.MeshBasicMaterial({
          color: accentColor,
          transparent: true,
          opacity: 0.0,
          depthWrite: false
        })
      );
      group.add(haloMesh);

      // Crisp floating label sprite
      const spriteMat = new THREE.SpriteMaterial({
        map: createLabelTexture(sp.shortLabel, isOverhead, unrouted),
        transparent: true,
        depthTest: false
      });
      const labelSprite = new THREE.Sprite(spriteMat);
      labelSprite.scale.set(0.44, 0.16, 1);
      labelSprite.position.set(0, isOverhead ? -0.26 : 0.36, 0);
      group.add(labelSprite);

      scene.add(group);
      speakerVisuals.push({ id: sp.id, glowMat, haloMesh, labelSprite, isOverhead });
    }

    // Movable Sound Source Sphere + Vertical Height Handle + Floor Stem + Propagation Rings
    const sourceGroup = new THREE.Group();
    const orbMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 28, 28),
      new THREE.MeshStandardMaterial({
        color: '#ffad3b',
        emissive: '#ffad3b',
        emissiveIntensity: 0.75,
        roughness: 0.22,
        metalness: 0.3
      })
    );
    sourceGroup.add(orbMesh);

    const orbLight = new THREE.PointLight('#ffad3b', 1.6, 4.5);
    sourceGroup.add(orbLight);

    // Dedicated vertical height handle ring above orb
    const heightHandle = new THREE.Mesh(
      new THREE.TorusGeometry(0.24, 0.015, 12, 32),
      new THREE.MeshBasicMaterial({ color: '#6ec8ff', transparent: true, opacity: 0.75 })
    );
    heightHandle.rotation.x = Math.PI / 2;
    sourceGroup.add(heightHandle);

    // Propagation rings
    const propRings: THREE.Mesh[] = [];
    for (let i = 0; i < 3; i++) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.2, 0.225, 36),
        new THREE.MeshBasicMaterial({
          color: '#ffad3b',
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.45,
          depthWrite: false
        })
      );
      ring.rotation.x = -Math.PI / 2;
      sourceGroup.add(ring);
      propRings.push(ring);
    }

    scene.add(sourceGroup);

    // Floor stem drop line connecting sound source to floor projection
    const stemGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 1.1, 0)
    ]);
    const stemLine = new THREE.Line(
      stemGeom,
      new THREE.LineBasicMaterial({ color: '#ffad3b', transparent: true, opacity: 0.45 })
    );
    scene.add(stemLine);

    const floorDot = new THREE.Mesh(
      new THREE.RingGeometry(0.05, 0.09, 20),
      new THREE.MeshBasicMaterial({ color: '#ffad3b', side: THREE.DoubleSide, transparent: true, opacity: 0.55 })
    );
    floorDot.rotation.x = -Math.PI / 2;
    floorDot.position.y = 0.01;
    scene.add(floorDot);

    // Raycaster & 3D Dragging (Normal = XZ horizontal plane, Shift or Height Handle = Vertical Y)
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    const dragPlane = new THREE.Plane();
    const intersectPt = new THREE.Vector3();
    let dragMode: 'none' | 'xz' | 'y' = 'none';
    let dragStartY = 1.1;
    let dragStartClientY = 0;

    const getPointerNdc = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerDown = (ev: PointerEvent) => {
      getPointerNdc(ev);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects([orbMesh, heightHandle], false);
      if (hits.length > 0) {
        const hitHandle = hits[0].object === heightHandle;
        dragMode = ev.shiftKey || hitHandle ? 'y' : 'xz';
        dragStartY = sourcePosRef.current.y;
        dragStartClientY = ev.clientY;
        dragPlane.setFromNormalAndCoplanarPoint(
          new THREE.Vector3(0, 1, 0),
          new THREE.Vector3(0, sourcePosRef.current.y, 0)
        );
        controls.enabled = false;
        renderer.domElement.setPointerCapture(ev.pointerId);
      }
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (dragMode === 'none') return;
      if (activeSceneRef.current !== 'manual') return;

      if (dragMode === 'y') {
        const deltaPx = dragStartClientY - ev.clientY;
        const nextPos = clampToRoom({
          ...sourcePosRef.current,
          y: dragStartY + deltaPx * 0.012
        });
        sourcePosRef.current = nextPos;
        setSourcePos(nextPos);
        const gains = vbapPanner.computeGains(nextPos, lfeSendRef.current);
        onUpdateGainsRef.current(gains);
      } else {
        getPointerNdc(ev);
        raycaster.setFromCamera(pointer, camera);
        if (raycaster.ray.intersectPlane(dragPlane, intersectPt)) {
          const nextPos = clampToRoom({
            x: intersectPt.x,
            y: sourcePosRef.current.y,
            z: intersectPt.z
          });
          sourcePosRef.current = nextPos;
          setSourcePos(nextPos);
          const gains = vbapPanner.computeGains(nextPos, lfeSendRef.current);
          onUpdateGainsRef.current(gains);
        }
      }
    };

    const onPointerUp = (ev: PointerEvent) => {
      if (dragMode !== 'none') {
        dragMode = 'none';
        controls.enabled = true;
        try {
          renderer.domElement.releasePointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // Camera Presets & Keyboard Controls (C = Reset, R = Rotate 90°)
    cameraActionsRef.current = {
      reset: () => {
        camera.position.set(4.8, 3.8, 5.2);
        controls.target.set(0, 1.15, 0);
        controls.update();
      },
      rotate90: () => {
        const offset = camera.position.clone().sub(controls.target);
        offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
        camera.position.copy(controls.target).add(offset);
        controls.update();
      },
      listenerView: () => {
        camera.position.set(0, LISTENER_POS.y + 0.15, 0.35);
        controls.target.set(0, 1.25, -2.6);
        controls.update();
      },
      topView: () => {
        camera.position.set(0, 8.6, 0.01);
        controls.target.set(0, 0, 0);
        controls.update();
      }
    };

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement) return;
      if (ev.key === 'c' || ev.key === 'C') cameraActionsRef.current.reset();
      if (ev.key === 'r' || ev.key === 'R') cameraActionsRef.current.rotate90();
    };
    window.addEventListener('keydown', onKeyDown);

    // ResizeObserver for responsive widescreen layout
    const ro = new ResizeObserver(() => {
      if (!container) return;
      const w = container.clientWidth;
      const h = container.clientHeight;
      if (w > 0 && h > 0) {
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      }
    });
    ro.observe(container);

    // Animation loop
    let animId = 0;
    let sceneClockStart = performance.now();
    let lastSceneId: SpatialSceneId = activeSceneRef.current;
    let lastUiSync = 0;

    const animate = (now: number) => {
      animId = requestAnimationFrame(animate);

      if (activeSceneRef.current !== lastSceneId) {
        lastSceneId = activeSceneRef.current;
        sceneClockStart = now;
      }

      // Evaluate choreographed real-life Cinema & Music scene trajectory
      if (isPlayingRef.current && activeSceneRef.current !== 'manual') {
        const elapsedSec = (now - sceneClockStart) / 1000;
        const frame = evaluateSceneFrame(activeSceneRef.current, elapsedSec);
        const clamped = clampToRoom(frame.position);
        sourcePosRef.current = clamped;
        const gains = vbapPanner.computeGains(clamped, frame.lfeSend);
        liveGainsRef.current = gains;
        onUpdateGainsRef.current(gains);
        if (now - lastUiSync > 60) {
          lastUiSync = now;
          setSourcePos(clamped);
        }
      }

      // Update Sound Source Sphere & Floor Stem
      const p = sourcePosRef.current;
      sourceGroup.position.set(p.x, p.y, p.z);
      floorDot.position.set(p.x, 0.01, p.z);
      const stemAttr = stemGeom.attributes.position as THREE.BufferAttribute;
      stemAttr.setXYZ(0, p.x, 0, p.z);
      stemAttr.setXYZ(1, p.x, p.y, p.z);
      stemAttr.needsUpdate = true;

      // Update Propagation Rings
      const tSec = now * 0.001;
      for (let i = 0; i < propRings.length; i++) {
        const ring = propRings[i];
        ring.visible = showRingsRef.current && isPlayingRef.current;
        if (ring.visible) {
          const phase = (tSec * 0.9 + i / propRings.length) % 1.0;
          const scale = 1 + phase * 6.5;
          ring.scale.set(scale, scale, 1);
          (ring.material as THREE.MeshBasicMaterial).opacity = (1 - phase) * 0.45;
        }
      }

      // X-Ray Walls Toggle
      wallMat.opacity = xrayWallsRef.current ? 0.16 : 0.92;
      wallMat.depthWrite = !xrayWallsRef.current;

      // Update Speaker Glow strictly proportional to real-time hardware VBAP gains
      const gains = liveGainsRef.current;
      for (const sv of speakerVisuals) {
        sv.labelSprite.visible = showLabelsRef.current;
        const g = isPlayingRef.current ? (gains[sv.id] ?? 0) : 0;
        sv.glowMat.emissiveIntensity = 0.06 + g * 2.4;
        const haloMat = sv.haloMesh.material as THREE.MeshBasicMaterial;
        haloMat.opacity = g * 0.42;
        const haloScale = 0.8 + g * 0.75;
        sv.haloMesh.scale.set(haloScale, haloScale, haloScale);
      }

      controls.update();
      renderer.render(scene, camera);
    };
    animId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(animId);
      ro.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [channelMap]);

  const handleResetCenter = () => {
    const center: Vec3 = { x: 0, y: 1.1, z: -1.65 };
    setSourcePos(center);
    const gains = vbapPanner.computeGains(center, lfeSend);
    onUpdateGains(gains);
  };

  const handleHeightSlider = (y: number) => {
    const next = clampToRoom({ ...sourcePos, y });
    setSourcePos(next);
    const gains = vbapPanner.computeGains(next, lfeSend);
    onUpdateGains(gains);
  };

  const handleLfeSlider = (val: number) => {
    setLfeSend(val);
    const gains = vbapPanner.computeGains(sourcePos, val);
    onUpdateGains(gains);
  };

  const handleTogglePlay = () => {
    if (isPlaying) {
      onStop();
    } else {
      const gains = vbapPanner.computeGains(sourcePos, lfeSend);
      onStartSpatial(
        gains,
        activeScene === 'manual' ? manualSignal : 'scene',
        activeScene
      );
    }
  };

  const currentSceneDef = SCENE_MAP[activeScene];

  return (
    <div className="main-workspace">
      {/* Left: Full 3D Three.js Room Stage */}
      <div className="stage-pane">
        <div className="hud-bar">
          <div className="hud-group">
            <button className="btn btn-sm" onClick={() => cameraActionsRef.current.reset()}>
              Perspective (C)
            </button>
            <button className="btn btn-sm" onClick={() => cameraActionsRef.current.listenerView()}>
              Listener POV
            </button>
            <button className="btn btn-sm" onClick={() => cameraActionsRef.current.topView()}>
              Top View
            </button>
            <button className="btn btn-sm" onClick={() => cameraActionsRef.current.rotate90()}>
              ↻ 90° (R)
            </button>
          </div>

          <div className="hud-group">
            <button
              className={`btn btn-sm ${showLabels ? 'btn-amber' : ''}`}
              onClick={() => setShowLabels((v) => !v)}
            >
              Labels
            </button>
            <button
              className={`btn btn-sm ${showRings ? 'btn-amber' : ''}`}
              onClick={() => setShowRings((v) => !v)}
            >
              Wave Rings
            </button>
            <button
              className={`btn btn-sm ${xrayWalls ? 'btn-amber' : ''}`}
              onClick={() => setXrayWalls((v) => !v)}
            >
              X-Ray Walls
            </button>
          </div>
        </div>

        <div ref={mountRef} style={{ width: '100%', height: '100%' }} />

        <div className="hud-xyz">
          <span>
            <span style={{ color: 'var(--text-muted)' }}>X </span>
            <span style={{ color: 'var(--accent-amber)' }}>
              {sourcePos.x >= 0 ? `+${sourcePos.x.toFixed(2)}` : sourcePos.x.toFixed(2)}m
            </span>
          </span>
          <span>
            <span style={{ color: 'var(--text-muted)' }}>Y(HT) </span>
            <span style={{ color: 'var(--overhead-ice)' }}>{sourcePos.y.toFixed(2)}m</span>
          </span>
          <span>
            <span style={{ color: 'var(--text-muted)' }}>Z </span>
            <span style={{ color: 'var(--text-primary)' }}>
              {sourcePos.z >= 0 ? `+${sourcePos.z.toFixed(2)}` : sourcePos.z.toFixed(2)}m
            </span>
          </span>
          <span>
            <span style={{ color: 'var(--text-muted)' }}>ENGINE </span>
            <span style={{ color: 'var(--ok-green)' }}>3D VBAP CONST-PWR</span>
          </span>
        </div>

        <div className="hud-hint">
          Drag Orb: X/Z • Shift+Drag or Blue Ring: Height (Y) • Orbit: Left/Right Drag
        </div>
      </div>

      {/* Right: Spatial Controls + Real-Life Cinema & Music Scenes */}
      <aside className="inspector-pane">
        {/* Active Scene Photographic Plate & Transport */}
        <div className="inspector-section">
          <div className="photo-plate">
            <img src={currentSceneDef.photoPath} alt={currentSceneDef.name} />
            <div className="photo-plate-overlay">
              <div className="photo-plate-kicker">{currentSceneDef.subtitle}</div>
              <div className="photo-plate-title">{currentSceneDef.name}</div>
            </div>
          </div>

          <p style={{ fontSize: 11.5, color: 'var(--text-secondary)', marginBottom: 10 }}>
            {currentSceneDef.description}
          </p>

          <div style={{ display: 'flex', gap: 6 }}>
            <button
              className={`btn ${isPlaying ? 'btn-amber' : 'btn-solid-amber'}`}
              style={{ flex: 1 }}
              onClick={handleTogglePlay}
            >
              {isPlaying ? '■ Stop Spatial Audio' : `▶ Start ${currentSceneDef.shortName}`}
            </button>
            <button className="btn" onClick={handleResetCenter} title="Reset sound source to center">
              Center
            </button>
          </div>
        </div>

        {/* Real-Life Cinema & Music Scenes */}
        <div className="inspector-section">
          <div className="section-header">
            <span className="section-title">Cinema &amp; Music Spatial Scenes</span>
            <span className="mono" style={{ fontSize: 9.5, color: 'var(--text-muted)' }}>
              LIVE 3D DSP
            </span>
          </div>
          <div className="scene-list">
            {SPATIAL_SCENES.map((sc) => (
              <button
                key={sc.id}
                className={`scene-card ${activeScene === sc.id ? 'active' : ''}`}
                onClick={() => {
                  const frame =
                    sc.id === 'manual'
                      ? { position: sourcePos, lfeSend }
                      : evaluateSceneFrame(sc.id, 0);
                  const gains = vbapPanner.computeGains(frame.position, frame.lfeSend);
                  onSelectScene(sc.id, gains);
                }}
              >
                <img src={sc.photoPath} alt={sc.name} className="scene-thumb" />
                <div className="scene-meta">
                  <div className="scene-cat">{sc.category}</div>
                  <div className="scene-name">{sc.name}</div>
                  <div className="scene-sub">{sc.subtitle}</div>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Emitter Elevation & LFE Bass Send */}
        <div className="inspector-section">
          <div className="section-header">
            <span className="section-title">Emitter Elevation &amp; LFE Send</span>
          </div>

          <div style={{ marginBottom: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
              <span className="kv-label">Height (Floor → Ceiling)</span>
              <span className="mono" style={{ fontSize: 11, color: 'var(--overhead-ice)' }}>
                {sourcePos.y.toFixed(2)} m
              </span>
            </div>
            <input
              type="range"
              min={0.25}
              max={2.66}
              step={0.02}
              value={sourcePos.y}
              disabled={activeScene !== 'manual'}
              onChange={(e) => handleHeightSlider(parseFloat(e.target.value))}
            />
          </div>

          <div style={{ marginBottom: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
              <span className="kv-label">LFE Low-Pass Bass Send</span>
              <span className="mono" style={{ fontSize: 11, color: 'var(--accent-amber)' }}>
                {Math.round(lfeSend * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={lfeSend}
              onChange={(e) => handleLfeSlider(parseFloat(e.target.value))}
            />
          </div>

          {activeScene === 'manual' && (
            <div>
              <div className="kv-label" style={{ marginBottom: 5 }}>Manual Emitter Signal</div>
              <div className="seg-group">
                {(['pink', 'white', 'tone-440', 'sweep'] as TestSignalType[]).map((sig) => (
                  <button
                    key={sig}
                    className={`seg-btn ${manualSignal === sig ? 'active' : ''}`}
                    onClick={() => onChangeManualSignal(sig)}
                  >
                    {sig === 'pink'
                      ? 'Pink Noise'
                      : sig === 'white'
                        ? 'White Noise'
                        : sig === 'tone-440'
                          ? '440 Hz Tone'
                          : 'Log Sweep'}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Live Hardware VBAP Gain Matrix */}
        <div className="inspector-section">
          <div className="section-header">
            <span className="section-title">Real-Time VBAP Hardware Gains</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 4 }}>
            {SPEAKER_IDS.map((id) => {
              const g = isPlaying ? liveGains[id] ?? 0 : 0;
              const unrouted = channelMap[id] === null;
              return (
                <div
                  key={id}
                  style={{
                    background: 'var(--bg-input)',
                    border: '1px solid var(--border-hairline)',
                    padding: '4px 6px',
                    opacity: unrouted ? 0.45 : 1
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontFamily: 'var(--font-mono)', fontSize: 10 }}>
                    <span style={{ color: id.startsWith('T') ? 'var(--overhead-ice)' : 'var(--text-primary)' }}>
                      {id}
                    </span>
                    <span style={{ color: g > 0.05 ? 'var(--accent-amber)' : 'var(--text-muted)' }}>
                      {Math.round(g * 100)}%
                    </span>
                  </div>
                  <div style={{ height: 3, background: '#1b202b', marginTop: 3 }}>
                    <div
                      style={{
                        height: '100%',
                        width: `${Math.round(g * 100)}%`,
                        background: id.startsWith('T') ? 'var(--overhead-ice)' : 'var(--accent-amber)'
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </aside>
    </div>
  );
};
