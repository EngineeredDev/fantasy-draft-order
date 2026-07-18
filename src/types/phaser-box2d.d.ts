// Minimal typings for the slice of phaser-box2d we use (the package ships plain JS).
// Extend this as we adopt more of the API.
declare module 'phaser-box2d/dist/PhaserBox2D.js' {
  export class b2Vec2 {
    x: number;
    y: number;
    constructor(x?: number, y?: number);
  }

  export interface b2WorldId { readonly __brand?: 'b2WorldId' }
  export interface b2BodyId { readonly __brand?: 'b2BodyId' }

  export const b2BodyType: {
    b2_staticBody: number;
    b2_kinematicBody: number;
    b2_dynamicBody: number;
  };

  export interface b2WorldDef { gravity: b2Vec2; [k: string]: unknown }
  export interface b2BodyDef {
    type: number;
    position: b2Vec2;
    fixedRotation: boolean;
    linearDamping: number;
    [k: string]: unknown;
  }

  export function b2DefaultWorldDef(): b2WorldDef;
  export function b2DefaultBodyDef(): b2BodyDef;

  export function CreateWorld(data: { worldDef?: b2WorldDef }): { worldId: b2WorldId };
  export function CreateCircle(data: {
    worldId?: b2WorldId; bodyDef?: b2BodyDef; position?: b2Vec2; type?: number;
    radius?: number; density?: number; friction?: number; restitution?: number;
  }): { bodyId: b2BodyId };
  export function CreateBoxPolygon(data: {
    worldId?: b2WorldId; bodyDef?: b2BodyDef; position?: b2Vec2; type?: number;
    size?: b2Vec2 | number; density?: number; friction?: number; restitution?: number;
  }): { bodyId: b2BodyId };

  export function b2World_Step(worldId: b2WorldId, dt: number, subSteps: number): void;
  export function b2DestroyWorld(worldId: b2WorldId): void;
  export function b2DestroyBody(bodyId: b2BodyId): void;
  export function b2Body_GetPosition(bodyId: b2BodyId): b2Vec2;
  export function b2Body_SetLinearVelocity(bodyId: b2BodyId, v: b2Vec2): void;
  export function b2Body_ApplyLinearImpulseToCenter(bodyId: b2BodyId, v: b2Vec2, wake: boolean): void;
}
