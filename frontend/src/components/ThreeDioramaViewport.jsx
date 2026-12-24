import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';

    function ThreeDioramaViewport({ seismicData, marineData, activeSlice }) {
      const mountRef = useRef(null);
      const propsRef = useRef({});

      useEffect(() => {
        propsRef.current = { seismicData, marineData, activeSlice };
      }, [seismicData, marineData, activeSlice]);

      useEffect(() => {
        const container = mountRef.current;
        if (!container) return;
        

        const w = container.clientWidth || 540;
        const h = container.clientHeight || 340;
        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 100);
        camera.position.set(0, 1.25, 6.2);
        camera.lookAt(0, 0, 0);

        let renderer;
        try {
          renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
        } catch { return; }
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(w, h);
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.1;
        container.innerHTML = '';
        container.appendChild(renderer.domElement);

        scene.add(new THREE.HemisphereLight(0xffffff, 0x64748b, 1.05));
        const keyLight = new THREE.DirectionalLight(0xfff7ed, 1.35);
        keyLight.position.set(4.5, 7, 5.5);
        scene.add(keyLight);

        // SCENE B: Isometric Crustal Terrain Slice (Flood, Swell, Seismic Rings)
        const groupB = new THREE.Group();
        scene.add(groupB);

        const slabMat = new THREE.MeshStandardMaterial({ color: 0xd6cab8, roughness: 0.65 });
        const slab = new THREE.Mesh(new THREE.BoxGeometry(3.6, 0.70, 2.45), slabMat);
        slab.position.y = -0.35;
        groupB.add(slab);

        const mantle = new THREE.Mesh(new THREE.BoxGeometry(3.52, 0.40, 2.38), new THREE.MeshStandardMaterial({ color: 0x78716c, roughness: 0.85 }));
        mantle.position.y = -0.90;
        groupB.add(mantle);

        const riverMat = new THREE.MeshPhysicalMaterial({ color: 0x0ea5e9, roughness: 0.16, clearcoat: 1.0, transparent: true, opacity: 0.88 });
        const riverMesh = new THREE.Mesh(new THREE.BoxGeometry(3.62, 0.26, 0.84), riverMat);
        riverMesh.position.set(0, 0.06, 0.05);
        groupB.add(riverMesh);

        const waveGeo = new THREE.PlaneGeometry(3.5, 0.88, 18, 6);
        const waveMat = new THREE.MeshPhysicalMaterial({ color: 0x38bdf8, roughness: 0.18, clearcoat: 1.0, side: THREE.DoubleSide, transparent: true, opacity: 0 });
        const waveMesh = new THREE.Mesh(waveGeo, waveMat);
        waveMesh.rotation.x = -Math.PI / 2; waveMesh.position.set(0, 0.22, 0.84);
        groupB.add(waveMesh);

        const qRings = [0, 1, 2].map(i => {
          const rm = new THREE.Mesh(
            new THREE.RingGeometry(0.28 + i * 0.30, 0.35 + i * 0.30, 48),
            new THREE.MeshBasicMaterial({ color: 0xff331f, side: THREE.DoubleSide, transparent: true, opacity: 0 })
          );
          rm.rotation.x = -Math.PI / 2; rm.position.set(0.35, -0.82 - i * 0.05, -0.15);
          groupB.add(rm);
          return rm;
        });

        let dragging = false, lx = 0, ly = 0, rotY = 0.28, rotX = 0.16, curY = 0.28, curX = 0.16;
        const onDown = (e) => { dragging = true; lx = e.clientX; ly = e.clientY; };
        const onMove = (e) => {
          if (!dragging) return;
          rotY += (e.clientX - lx) * 0.008;
          rotX = Math.max(-0.45, Math.min(0.6, rotX + (e.clientY - ly) * 0.006));
          lx = e.clientX; ly = e.clientY;
        };
        const onUp = () => { dragging = false; };
        const onResize = () => {
          if (!container) return;
          const nw = container.clientWidth || 540, nh = container.clientHeight || 340;
          camera.aspect = nw / nh; camera.updateProjectionMatrix(); renderer.setSize(nw, nh);
        };

        let ctxLost = false;
        const onCtxLost = (e) => { e.preventDefault(); ctxLost = true; };
        const onCtxRestored = () => { ctxLost = false; onResize(); };
        renderer.domElement.addEventListener('webglcontextlost', onCtxLost, false);
        renderer.domElement.addEventListener('webglcontextrestored', onCtxRestored, false);
        renderer.domElement.addEventListener('pointerdown', onDown);
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('resize', onResize);

        let raf = null;
        const clock = new THREE.Clock();
        const animate = () => {
          raf = requestAnimationFrame(animate);
          if (document.hidden || ctxLost) return;
          const t = clock.getElapsedTime();
          const { seismicData: sd, marineData: md, activeSlice: sl } = propsRef.current;
          curY += (rotY - curY) * 0.08; curX += (rotX - curX) * 0.08;

          groupB.rotation.y = curY + Math.sin(t * 0.25) * 0.15;
          groupB.rotation.x = 0.34 + curX * 0.3;
          const fr = Math.max(0.2, Math.min(2.6, sl?.floodRatio ?? 0.45));
          riverMesh.scale.y = 0.6 + fr * 0.85;
          riverMesh.position.y = 0.02 + (fr - 0.4) * 0.14;
          riverMat.color.setHex(fr >= 1.6 ? 0xff331f : fr >= 1.15 ? 0xf59e0b : 0x0ea5e9);
          slabMat.color.setHex((sl?.soilSatPct ?? 20) >= 55 ? 0x8c7b68 : 0xd6cab8);

          if (md?.hasWaves) {
            waveMat.opacity = 0.78;
            const pa = waveGeo.attributes.position;
            const amp = Math.min(0.26, Math.max(0.04, (md.waveHeight ?? 0.8) * 0.08));
            for (let i = 0; i < pa.count; i++) pa.setZ(i, Math.sin(pa.getX(i) * 2.6 + t * 2.8) * amp);
            pa.needsUpdate = true;
          } else { waveMat.opacity = 0; }

          const nq = sd?.nearest;
          const showQ = Boolean(nq && nq.mag >= 2.5 && nq.distKm <= 600);
          qRings.forEach((ring, idx) => {
            if (showQ) {
              const ph = (t * 0.9 + idx * 0.33) % 1;
              ring.scale.set(0.6 + ph * 1.4, 0.6 + ph * 1.4, 1);
              ring.material.opacity = (1 - ph) * (nq.mag >= 5 ? 0.9 : 0.55);
            } else { ring.material.opacity = 0; }
          });

          renderer.render(scene, camera);
        };
        animate();

        return () => {
          if (raf) cancelAnimationFrame(raf);
          renderer.domElement.removeEventListener('webglcontextlost', onCtxLost);
          renderer.domElement.removeEventListener('webglcontextrestored', onCtxRestored);
          renderer.domElement.removeEventListener('pointerdown', onDown);
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('resize', onResize);
          scene.traverse(obj => {
            if (obj.geometry) obj.geometry.dispose();
            if (obj.material) {
              if (Array.isArray(obj.material)) obj.material.forEach(m => m.dispose());
              else obj.material.dispose();
            }
          });
          renderer.dispose();
          if (container) container.innerHTML = '';
        };
      }, []);

      return <div ref={mountRef} className="w-full h-full touch-none cursor-grab active:cursor-grabbing select-none" title="Drag to orbit terrain cross-section" />;
    }

    // =========================================================================
    // 7. 5-DOMAIN TIMELINE SCRUBBER (28-TICK BAR + LIVE MARKER + RESET TO LIVE)
    // =========================================================================
    const SCRUB_DOMAINS = [
      { id: 'weather', label: 'Weather', sub: 'TEMP', color: '#FF331F', unitM: '°C', unitI: '°F' },
      { id: 'cape', label: 'Storm Risk', sub: 'CAPE', color: '#8B5CF6', unitM: 'J/kg', unitI: 'J/kg' },
      { id: 'pressure', label: 'Pressure', sub: 'MSL', color: '#0EA5E9', unitM: 'hPa', unitI: 'hPa' },
      { id: 'vpd', label: 'Fire Dryness', sub: 'VPD', color: '#F59E0B', unitM: 'kPa', unitI: 'kPa' },
      { id: 'flood', label: 'River Flood', sub: 'GloFAS', color: '#0284C7', unitM: 'm³/s', unitI: 'ft³/s' }
    ];


export default ThreeDioramaViewport;
