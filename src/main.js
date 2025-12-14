import { InputSystem } from './input-system.js';
import { GameEngine } from './game-engine.js';
import { NetworkManager } from './network-manager.js';

async function main() {
    const startBtn = document.getElementById('start-btn');
    const raceBtn = document.getElementById('race-btn');
    const calScreen = document.getElementById('calibration-screen');
    const uiLayer = document.getElementById('ui-layer');

    const input = new InputSystem();
    const net = new NetworkManager();
    const game = new GameEngine(document.getElementById('canvas-container'), input, net);

    // Initialize Network early
    try {
        await net.init();
        console.log("Network initialized");
    } catch(e) {
        console.error("Network init failed", e);
    }

    startBtn.addEventListener('click', async () => {
        startBtn.innerText = "Accessing Camera...";
        startBtn.disabled = true;
        
        await input.initWebcam();
        
        startBtn.style.display = 'none';
        raceBtn.style.display = 'inline-block';
        
        document.querySelector('.status-text').innerHTML = 
            "Great! <br>Lean Left/Right to test steering.<br>Crouch to test speed boost.<br>Raise hands to test Jump.";
    });

    raceBtn.addEventListener('click', () => {
        calScreen.style.display = 'none';
        uiLayer.style.display = 'flex';
        
        // Start Game
        if(input.audioCtx && input.audioCtx.state === 'suspended') {
            input.audioCtx.resume();
        }
        
        game.init();
        
        // Attempt full screen if possible
        try {
            document.documentElement.requestFullscreen();
        } catch(e) {}
    });
}

main();

