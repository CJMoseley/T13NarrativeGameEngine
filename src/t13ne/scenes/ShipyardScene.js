import * as THREE from 'three';
import Logger from '../core/Logger.js';
import { Scene } from '../core/Scene.js';
import { buildBasicRacerMesh } from '../procgen/ships/T13ShipBlueprint.js';
import { buildComponentBrochureMesh } from '../procgen/ships/ComponentBrochureGenerator.js';
import { ShipDesignerController } from '../games/wormhole-racers/ShipDesignerController.js';

export class ShipyardScene extends Scene {
    constructor(viewManager, sceneData = {}) {
        super(viewManager, sceneData);
        this.physics = this.gameEngine?.physicsEngine || null;
        this.campaign = sceneData.campaign || null;
        this.station = sceneData.station || null;
        this.economy = sceneData.economy || this.campaign?.economy || null;
        this.shipDesigner = sceneData.shipDesigner || this.campaign?.shipDesigner || new ShipDesignerController();
        this.shipPreviewGroup = null;
        this.brochurePreviewGroup = null;
        this.active = false;
    }

    async onLoad() {
        Logger.message('ShipyardScene: Loading...');
        this.active = true;

        if (this.activeCamera) {
            this.activeCamera.position.set(8, 8, 12);
            this.activeCamera.lookAt(0, 0, 0);
        }

        const ambientLight = new THREE.AmbientLight(0x404040);
        this.scene.add(ambientLight);
        const directionalLight = new THREE.DirectionalLight(0xffffff, 1);
        directionalLight.position.set(10, 10, 10);
        this.scene.add(directionalLight);

        const gridHelper = new THREE.GridHelper(20, 20, 0x444444, 0x222222);
        this.scene.add(gridHelper);

        this.mountShipPreview();
        const firstCatalogItem = this.getAvailableCatalog()[0] || null;
        if (firstCatalogItem) {
            this.previewComponentBrochure(firstCatalogItem);
        }

        if (this.physics && this.viewManager?.renderer) {
            this.physics.setContext({
                scene: this.scene,
                camera: this.activeCamera,
                renderer: this.viewManager.renderer
            });
        }

        if (typeof window !== 'undefined' && this.viewManager?.renderer) {
            this.setupControls('trackball', {
                rotateSpeed: 2.0,
                zoomSpeed: 1.2,
                panSpeed: 0.8
            });
            this.animate();
        }
    }

    mountShipPreview() {
        if (this.shipPreviewGroup) {
            this.scene.remove(this.shipPreviewGroup);
        }
        const ship = this.gameEngine?.playerShip || this.shipDesigner?.ship;
        if (ship?.mesh) {
            this.shipPreviewGroup = ship.mesh;
        } else if (ship) {
            this.shipPreviewGroup = buildBasicRacerMesh(ship);
        }
        if (this.shipPreviewGroup) {
            this.scene.add(this.shipPreviewGroup);
        }
        return this.shipPreviewGroup;
    }

    previewComponentBrochure(component) {
        if (!component) return null;
        if (this.brochurePreviewGroup) {
            this.scene.remove(this.brochurePreviewGroup);
        }
        const lod = buildComponentBrochureMesh(component);
        lod.position.set(5.5, 1.5, 0);
        this.brochurePreviewGroup = lod;
        this.scene.add(lod);
        return lod;
    }

    getAvailableCatalog({ includeScrapyard = true } = {}) {
        const shop = this.economy?.getShopCatalog?.(this.station) || this.shipDesigner.getCorporateCatalog();
        if (!includeScrapyard) return shop;
        const scrap = this.economy?.getScrapyardCatalog?.(this.station) || [];
        return [...shop, ...scrap];
    }

    purchaseAndInstall(componentId, options = {}) {
        if (this.economy && this.station) {
            const res = this.economy.purchaseComponent(componentId, this.shipDesigner, {
                station: this.station,
                ...options
            });
            if (res.ok) this.mountShipPreview();
            return res;
        }
        const res = this.shipDesigner.installComponent(componentId, options);
        if (res.ok) this.mountShipPreview();
        return res;
    }

    routeConduit(instanceId = null, options = {}) {
        return this.shipDesigner.routeWiringConduit(instanceId, options);
    }

    async launchRace(raceId = null, options = {}) {
        if (this.campaign?.enterLeagueRace) {
            return this.campaign.enterLeagueRace(raceId, options);
        }
        return { ok: false, error: 'NO_CAMPAIGN_CONTROLLER' };
    }

    async undockToOrbit() {
        if (this.campaign?.orbitPlanet) {
            return this.campaign.orbitPlanet(0);
        }
        return { ok: true };
    }

    onUnload() {
        super.onUnload();
        this.active = false;
        const ship = this.gameEngine?.playerShip;
        if (ship && ship.mesh && ship.mesh.parent === this.scene) {
            this.scene.remove(ship.mesh);
        }
    }
}
