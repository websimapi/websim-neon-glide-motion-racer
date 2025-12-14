export class NetworkManager {
    constructor() {
        this.room = new WebsimSocket();
        this.peers = {};
        this.id = null;
    }

    async init() {
        await this.room.initialize();
        this.id = this.room.clientId;
        
        this.room.subscribePresence((presence) => {
            // Presence contains { clientId: { x, y, z, qx, qy, qz, qw, state } }
            this.peers = presence;
        });
        
        // Initial sync
        this.peers = this.room.presence;
        
        return this.id;
    }

    updatePlayerState(position, quaternion, animationState) {
        this.room.updatePresence({
            x: position.x,
            y: position.y,
            z: position.z,
            qx: quaternion.x,
            qy: quaternion.y,
            qz: quaternion.z,
            qw: quaternion.w,
            anim: animationState // 'idle', 'turnLeft', 'turnRight', 'jump', 'crouch'
        });
    }

    getPeers() {
        return this.peers;
    }
}

