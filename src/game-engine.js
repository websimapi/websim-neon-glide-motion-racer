import * as THREE from 'three';
import * as CANNON from 'cannon-es';

export class GameEngine {
    constructor(container, inputSystem, networkManager) {
        this.container = container;
        this.input = inputSystem;
        this.net = networkManager;
        
        this.scene = null;
        this.camera = null;
        this.renderer = null;
        this.world = null; // Physics world
        
        this.playerBody = null;
        this.playerMesh = null;
        this.peers = new Map(); // Remote player meshes
        
        this.clock = new THREE.Clock();
        this.materials = {};
        
        this.lastSafePos = new CANNON.Vec3(0, 10, 0);
        
        // Game params
        this.speed = 0;
        this.maxSpeed = 30; // 30m/s ~ 100km/h
        this.boostMultiplier = 1;
        this.isJumping = false;
        
        this.assets = {
            board: 'board_texture.png',
            sky: 'skybox.png',
            grid: 'grid_floor.png'
        };

        this.audio = {
            ctx: new (window.AudioContext || window.webkitAudioContext)(),
            engine: null,
            wind: null
        };
    }

    async init() {
        // Three JS Setup
        this.scene = new THREE.Scene();
        this.scene.fog = new THREE.FogExp2(0x000510, 0.002);

        this.camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.1, 1000);
        this.camera.position.set(0, 3, 5);

        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.renderer.shadowMap.enabled = true;
        this.container.appendChild(this.renderer.domElement);

        // Lighting
        const ambient = new THREE.AmbientLight(0x404040, 2);
        this.scene.add(ambient);
        const dirLight = new THREE.DirectionalLight(0xffffff, 1);
        dirLight.position.set(10, 20, 10);
        dirLight.castShadow = true;
        this.scene.add(dirLight);

        // Physics Setup
        this.world = new CANNON.World();
        this.world.gravity.set(0, -20, 0);
        this.world.defaultContactMaterial.friction = 0.0; // Slick hover feel

        this.initMaterials();
        this.buildWorld();
        this.createPlayer();
        this.initAudio();

        window.addEventListener('resize', this.onWindowResize.bind(this));
        
        this.animate();
    }

    initMaterials() {
        const texLoader = new THREE.TextureLoader();
        
        // Skybox
        const skyTex = texLoader.load(this.assets.sky);
        skyTex.mapping = THREE.EquirectangularReflectionMapping;
        this.scene.background = skyTex;
        this.scene.environment = skyTex;

        // Grid
        const gridTex = texLoader.load(this.assets.grid);
        gridTex.wrapS = THREE.RepeatWrapping;
        gridTex.wrapT = THREE.RepeatWrapping;
        gridTex.repeat.set(10, 100);
        
        this.materials.track = new THREE.MeshStandardMaterial({ 
            map: gridTex, 
            emissive: 0x220033, 
            roughness: 0.2,
            metalness: 0.8
        });

        // Board
        this.materials.board = new THREE.MeshStandardMaterial({
            map: texLoader.load(this.assets.board),
            color: 0xffffff,
            roughness: 0.3
        });

        this.materials.peer = new THREE.MeshBasicMaterial({ color: 0xff0000 });
    }

    buildWorld() {
        // Create a long downhill track
        const segments = 20;
        const segmentLength = 100;
        
        for(let i=0; i<segments; i++) {
            const groundGeo = new THREE.BoxGeometry(40, 1, segmentLength);
            const groundMesh = new THREE.Mesh(groundGeo, this.materials.track);
            
            // Positioning: Each segment lower than the last
            const zPos = -i * segmentLength;
            const yPos = -i * 15; // Slope gradient
            
            groundMesh.position.set(0, yPos, zPos);
            // Slight rotation for slope
            groundMesh.rotation.x = -0.15; // Downhill
            
            groundMesh.receiveShadow = true;
            this.scene.add(groundMesh);

            // Physics body
            const groundBody = new CANNON.Body({
                mass: 0, // static
                shape: new CANNON.Box(new CANNON.Vec3(20, 0.5, segmentLength/2))
            });
            groundBody.position.copy(groundMesh.position);
            groundBody.quaternion.copy(groundMesh.quaternion);
            this.world.addBody(groundBody);

            // Obstacles
            if (i > 1) { // Skip start area
                this.addObstacles(i, zPos, yPos);
            }
        }
    }

    addObstacles(seed, zBase, yBase) {
        // Simple pillars
        const num = 3;
        for(let j=0; j<num; j++) {
            const xOff = (Math.random() - 0.5) * 30;
            const zOff = (Math.random() - 0.5) * 80;
            
            const geo = new THREE.CylinderGeometry(1, 1, 5, 8);
            const mat = new THREE.MeshStandardMaterial({ color: 0x00ffff, emissive: 0x004444 });
            const mesh = new THREE.Mesh(geo, mat);
            
            // Adjust Y for slope approx
            const ySlopeAdj = Math.tan(0.15) * zOff;

            mesh.position.set(xOff, yBase + 2.5 + ySlopeAdj, zBase + zOff);
            mesh.rotation.x = -0.15; // Align with slope normal roughly
            
            this.scene.add(mesh);

            const body = new CANNON.Body({
                mass: 5,
                shape: new CANNON.Cylinder(1, 1, 5, 8),
                type: CANNON.Body.STATIC
            });
            body.position.copy(mesh.position);
            body.quaternion.copy(mesh.quaternion);
            this.world.addBody(body);
        }
    }

    createPlayer() {
        const shape = new CANNON.Box(new CANNON.Vec3(0.5, 0.1, 1));
        this.playerBody = new CANNON.Body({
            mass: 60,
            fixedRotation: true,
            position: new CANNON.Vec3(0, 10, 0),
            angularDamping: 0.9,
            linearDamping: 0.1
        });
        this.playerBody.addShape(shape);
        this.world.addBody(this.playerBody);

        // Visuals
        const boardGeo = new THREE.BoxGeometry(1, 0.2, 2);
        this.playerMesh = new THREE.Mesh(boardGeo, this.materials.board);
        
        // Add a "rider" placeholder (glowing capsule)
        const riderGeo = new THREE.CapsuleGeometry(0.4, 1.4, 4, 8);
        const riderMat = new THREE.MeshStandardMaterial({ color: 0x00ff00, transparent: true, opacity: 0.8 });
        const rider = new THREE.Mesh(riderGeo, riderMat);
        rider.position.y = 0.8;
        this.playerMesh.add(rider);

        this.scene.add(this.playerMesh);
    }

    async initAudio() {
        const loadSound = async (url) => {
            const response = await fetch(url);
            const arrayBuffer = await response.arrayBuffer();
            return await this.audio.ctx.decodeAudioData(arrayBuffer);
        };

        const engineBuffer = await loadSound('hover_loop.mp3');
        const windBuffer = await loadSound('wind_rush.mp3');
        this.jumpBuffer = await loadSound('jump_boost.mp3');

        // Engine Loop
        this.audio.engine = this.audio.ctx.createBufferSource();
        this.audio.engine.buffer = engineBuffer;
        this.audio.engine.loop = true;
        this.audio.engineGain = this.audio.ctx.createGain();
        this.audio.engineGain.gain.value = 0;
        this.audio.engine.connect(this.audio.engineGain);
        this.audio.engineGain.connect(this.audio.ctx.destination);
        this.audio.engine.start(0);

        // Wind Loop
        this.audio.wind = this.audio.ctx.createBufferSource();
        this.audio.wind.buffer = windBuffer;
        this.audio.wind.loop = true;
        this.audio.windGain = this.audio.ctx.createGain();
        this.audio.windGain.gain.value = 0;
        this.audio.wind.connect(this.audio.windGain);
        this.audio.windGain.connect(this.audio.ctx.destination);
        this.audio.wind.start(0);
    }

    playSound(buffer) {
        if (!buffer || !this.audio.ctx) return;
        const source = this.audio.ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(this.audio.ctx.destination);
        source.start(0);
    }

    updatePhysics() {
        const input = this.input.getState();
        
        // Apply forces based on input
        const force = new CANNON.Vec3(0, 0, 0);
        
        // Gravity Assist (Slope is negative Z)
        // Base forward propulsion just for being on board
        force.z = -200; 

        // Steering
        this.playerBody.velocity.x += input.steer * 0.5;
        this.playerBody.velocity.x *= 0.95; // Damping lateral

        // Rotation visual
        const targetRoll = -input.steer * 0.5;
        const currentQ = this.playerMesh.quaternion;
        
        // Crouching (Boost)
        if(input.crouch) {
            force.z -= 400; // Extra push
            this.maxSpeed = 50;
            // Visual squash?
            this.playerMesh.children[0].scale.set(1, 0.5, 1);
        } else {
            this.maxSpeed = 30;
            this.playerMesh.children[0].scale.set(1, 1, 1);
        }

        // Jumping
        if(input.jump && !this.isJumping) {
            // Check if grounded (raycast or check height vs track logic)
            // Simplified: allow jump if y velocity is near 0
            if(Math.abs(this.playerBody.velocity.y) < 1) {
                this.playerBody.velocity.y = 10;
                this.isJumping = true;
                this.playSound(this.jumpBuffer);
                setTimeout(() => { this.isJumping = false; }, 1000);
            }
        }

        this.playerBody.applyForce(force, this.playerBody.position);

        // Speed Limit
        const vel = this.playerBody.velocity;
        const speed = Math.sqrt(vel.x*vel.x + vel.z*vel.z);
        if(speed > this.maxSpeed) {
            const ratio = this.maxSpeed / speed;
            this.playerBody.velocity.x *= ratio;
            this.playerBody.velocity.z *= ratio;
        }

        this.world.step(1/60);

        // Copy physics to visual
        this.playerMesh.position.copy(this.playerBody.position);
        
        // Custom rotation handling (Physics is fixed rotation to prevent tumbling)
        // Visuals rotate to match slope and steering
        const euler = new THREE.Euler( -0.15, 0, targetRoll, 'XYZ' );
        this.playerMesh.setRotationFromEuler(euler);

        // Respawn if fallen
        if(this.playerBody.position.y < -300) {
            this.playerBody.velocity.set(0,0,0);
            this.playerBody.position.set(0, 10, 0);
        }

        // Audio update
        if(this.audio.ctx) {
            const speedRatio = speed / 50;
            this.audio.engineGain.gain.value = 0.2 + (speedRatio * 0.3);
            this.audio.windGain.gain.value = speedRatio * 0.8;
            this.audio.engine.playbackRate.value = 1 + speedRatio;
        }

        // HUD Update
        document.getElementById('vel-display').innerText = Math.round(speed * 3.6); // m/s to km/h
    }

    updateNetwork() {
        // Send our state
        this.net.updatePlayerState(this.playerMesh.position, this.playerMesh.quaternion, 'idle');

        // Render Peers
        const peers = this.net.getPeers();
        const myId = this.net.id;

        // Clean up disconnected
        this.peers.forEach((mesh, id) => {
            if(!peers[id]) {
                this.scene.remove(mesh);
                this.peers.delete(id);
            }
        });
        
        document.getElementById('player-count').innerText = Object.keys(peers).length;

        Object.keys(peers).forEach(key => {
            if(key === myId) return;
            
            const pData = peers[key];
            if(!pData.x) return; // Not initialized

            let peerMesh = this.peers.get(key);
            if(!peerMesh) {
                const geo = new THREE.BoxGeometry(1, 0.2, 2);
                peerMesh = new THREE.Mesh(geo, this.materials.peer);
                
                // Peer rider
                const rider = new THREE.Mesh(
                    new THREE.CapsuleGeometry(0.4, 1.4, 4, 8),
                    new THREE.MeshBasicMaterial({color: 0xff00ff, wireframe: true})
                );
                rider.position.y = 0.8;
                peerMesh.add(rider);

                this.scene.add(peerMesh);
                this.peers.set(key, peerMesh);
            }

            // Interpolation could go here, but direct setting for simplicity in this prototype
            peerMesh.position.set(pData.x, pData.y, pData.z);
            peerMesh.quaternion.set(pData.qx, pData.qy, pData.qz, pData.qw);
        });
    }

    onWindowResize() {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
    }

    animate() {
        requestAnimationFrame(this.animate.bind(this));
        
        const dt = this.clock.getDelta();
        
        this.updatePhysics();
        this.updateNetwork();

        // Camera Follow
        const offset = new THREE.Vec3(0, 3, 6);
        // Rotate offset by slope? roughly
        const targetPos = this.playerMesh.position.clone().add(offset);
        
        // Smooth camera
        this.camera.position.lerp(targetPos, 0.1);
        this.camera.lookAt(this.playerMesh.position.clone().add(new THREE.Vec3(0, 0, -5)));

        this.renderer.render(this.scene, this.camera);
    }
}

