import mpPose from '@mediapipe/pose';
const Pose = mpPose.Pose;

export class InputSystem {
    constructor() {
        this.state = {
            steer: 0, // -1 (left) to 1 (right)
            crouch: false,
            jump: false,
            calibrationOffset: 0
        };

        this.videoElement = document.getElementById('webcam-video');
        this.canvasElement = document.getElementById('skeleton-canvas');
        this.canvasCtx = this.canvasElement.getContext('2d');
        
        this.isActive = false;
        this.mode = 'keyboard'; // 'webcam', 'vr', 'keyboard'
        this.calibrated = false;
        
        // Debug/Fallback keys
        this.keys = { w: false, a: false, s: false, d: false, space: false };
        this.setupKeyboard();
    }

    setupKeyboard() {
        window.addEventListener('keydown', (e) => {
            if(e.code === 'KeyA' || e.code === 'ArrowLeft') this.keys.a = true;
            if(e.code === 'KeyD' || e.code === 'ArrowRight') this.keys.d = true;
            if(e.code === 'KeyW' || e.code === 'ArrowUp') this.keys.w = true; // Crouch in this game logic context (lean forward/down)
            if(e.code === 'KeyS' || e.code === 'ArrowDown') this.keys.s = true;
            if(e.code === 'Space') this.keys.space = true;
        });
        window.addEventListener('keyup', (e) => {
            if(e.code === 'KeyA' || e.code === 'ArrowLeft') this.keys.a = false;
            if(e.code === 'KeyD' || e.code === 'ArrowRight') this.keys.d = false;
            if(e.code === 'KeyW' || e.code === 'ArrowUp') this.keys.w = false;
            if(e.code === 'KeyS' || e.code === 'ArrowDown') this.keys.s = false;
            if(e.code === 'Space') this.keys.space = false;
        });
    }

    async initWebcam() {
        document.getElementById('loading').style.display = 'block';
        
        this.pose = new Pose({locateFile: (file) => {
            return `https://cdn.jsdelivr.net/npm/@mediapipe/pose@0.5.1675469404/${file}`;
        }});

        this.pose.setOptions({
            modelComplexity: 1,
            smoothLandmarks: true,
            enableSegmentation: false,
            minDetectionConfidence: 0.5,
            minTrackingConfidence: 0.5
        });

        this.pose.onResults(this.onPoseResults.bind(this));

        try {
            const stream = await navigator.mediaDevices.getUserMedia({ 
                video: { width: 640, height: 480, facingMode: 'user' } 
            });

            this.videoElement.srcObject = stream;
            
            await new Promise((resolve) => {
                this.videoElement.onloadedmetadata = () => {
                    this.videoElement.play();
                    resolve();
                };
            });

            this.mode = 'webcam';
            this.isActive = true;
            this.processVideoLoop();
            
            document.getElementById('loading').style.display = 'none';
            document.getElementById('cam-preview').style.display = 'block';
        } catch (e) {
            console.error("Webcam failed", e);
            document.getElementById('loading').innerText = "Webcam not found. Using Keyboard.";
            setTimeout(() => { document.getElementById('loading').style.display = 'none'; }, 2000);
            this.mode = 'keyboard';
        }
    }

    async processVideoLoop() {
        if (!this.isActive || this.mode !== 'webcam') return;

        if (this.videoElement.readyState >= 2) { // HAVE_CURRENT_DATA
            try {
                await this.pose.send({image: this.videoElement});
            } catch(e) {
                console.error("Pose send error", e);
            }
        }
        
        requestAnimationFrame(this.processVideoLoop.bind(this));
    }

    onPoseResults(results) {
        // Draw Skeleton
        this.canvasElement.width = this.videoElement.videoWidth;
        this.canvasElement.height = this.videoElement.videoHeight;
        this.canvasCtx.save();
        this.canvasCtx.clearRect(0, 0, this.canvasElement.width, this.canvasElement.height);
        
        // Simple visualization
        if(results.poseLandmarks) {
            this.drawLandmarks(results.poseLandmarks);
            this.processPose(results.poseLandmarks);
        }
        this.canvasCtx.restore();
    }

    drawLandmarks(landmarks) {
        const ctx = this.canvasCtx;
        const w = this.canvasElement.width;
        const h = this.canvasElement.height;
        
        ctx.fillStyle = '#00ff00';
        ctx.strokeStyle = '#00ff00';
        ctx.lineWidth = 2;

        const connections = [[11,12], [11,23], [12,24], [23,24], [11,13], [13,15], [12,14], [14,16]];
        
        connections.forEach(([i, j]) => {
            const p1 = landmarks[i];
            const p2 = landmarks[j];
            if(p1 && p2) {
                ctx.beginPath();
                ctx.moveTo(p1.x * w, p1.y * h);
                ctx.lineTo(p2.x * w, p2.y * h);
                ctx.stroke();
            }
        });
    }

    processPose(landmarks) {
        // 11: Left Shoulder, 12: Right Shoulder
        // 23: Left Hip, 24: Right Hip
        // 15: Left Wrist, 16: Right Wrist
        // 0: Nose

        const nose = landmarks[0];
        const lShoulder = landmarks[11];
        const rShoulder = landmarks[12];
        const lWrist = landmarks[15];
        const rWrist = landmarks[16];
        const lHip = landmarks[23];
        const rHip = landmarks[24];

        if(!nose || !lShoulder || !rShoulder) return;

        // Steering: Center of shoulders x vs Nose x
        const shoulderCenterX = (lShoulder.x + rShoulder.x) / 2;
        // Invert X because camera is mirrored
        const rawTilt = (nose.x - shoulderCenterX) * -1; 
        
        // Smooth dampening
        const sensitivity = 5.0; 
        this.state.steer = Math.max(-1, Math.min(1, rawTilt * sensitivity));

        // Crouch: Vertical distance between shoulders and hips
        const shoulderY = (lShoulder.y + rShoulder.y) / 2;
        const hipY = (lHip.y + rHip.y) / 2;
        const spineLength = Math.abs(hipY - shoulderY);

        // Calibration logic could go here, but for now using a heuristic
        // If spine compresses significantly
        this.state.crouch = spineLength < 0.25; // Heuristic threshold

        // Jump: Wrists above nose
        const wristsY = (lWrist.y + rWrist.y) / 2;
        this.state.jump = wristsY < nose.y;

        this.updateUI();
    }

    updateUI() {
        const indTilt = document.getElementById('ind-tilt');
        const indCrouch = document.getElementById('ind-crouch');
        const indJump = document.getElementById('ind-jump');

        if(indTilt) {
            indTilt.style.transform = `translateX(${this.state.steer * 20}px)`;
            if(Math.abs(this.state.steer) > 0.3) indTilt.classList.add('active');
            else indTilt.classList.remove('active');
        }

        if(indCrouch) {
            if(this.state.crouch) indCrouch.classList.add('active');
            else indCrouch.classList.remove('active');
        }

        if(indJump) {
            if(this.state.jump) indJump.classList.add('active');
            else indJump.classList.remove('active');
        }
    }

    getState() {
        if (this.mode === 'keyboard') {
            return {
                steer: (this.keys.d ? 1 : 0) - (this.keys.a ? 1 : 0),
                crouch: this.keys.w, // W to crouch/tuck
                jump: this.keys.space
            };
        }
        return this.state;
    }
}

