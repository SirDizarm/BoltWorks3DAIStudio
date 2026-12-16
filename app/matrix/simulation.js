import * as C from 'cannon-es';
import {integer} from './model.js';

export const fps = 120, lastFrame = 360;
export function bounds(doc) {
  const box = {};
  for(const [id,{part}] of doc.cells) {
    const s = doc.size, x = id%s, z = Math.floor(id/s)%s;
    const b = box[part] ??= {x, z, endX:x+1, endZ:z+1};
    b.x=Math.min(b.x,x); b.z=Math.min(b.z,z);
    b.endX=Math.max(b.endX,x+1); b.endZ=Math.max(b.endZ,z+1);
  }
  for(const b of Object.values(box)){
    b.w=b.endX-b.x; b.h=b.endZ-b.z;
    b.cx=b.x+b.w/2; b.cz=b.z+b.h/2;
  }
  return box;
}

// Top-down test rig. One box per part, scaled to a standard vehicle length.
// Record poses, not pixels. A detached piece leaves the body collision group
// so the solver cannot trap a thin bumper between the chassis and the wall.
export function simulate(doc, speed = doc.speed, threshold = doc.threshold) {
  integer(speed,1,24,'Speed'); integer(threshold,1,24,'Threshold');
  const {body,bumper} = bounds(doc);
  if(!body) throw Error('Paint body pixels before running the test.');
  const world = new C.World();
  const scale=4.5/Math.max(body.w,body.h, (bumper?.endX ?? 0)-body.x);
  const hull = b => new C.Box(new C.Vec3(b.w*scale/2,b.h*scale/2,.5));
  const chassis = new C.Body({mass:800,shape:hull(body),linearDamping:0,angularDamping:.85,collisionFilterGroup:1});
  chassis.angularFactor.set(0,0,1);
  chassis.linearFactor.set(1,1,0);
  chassis.velocity.x=speed;
  const offset=new C.Vec3();
  let mount;
  if(bumper) {
    offset.set((bumper.cx-body.cx)*scale,(bumper.cz-body.cz)*scale,0);
    mount=hull(bumper);
    chassis.addShape(mount,offset);
  }
  world.addBody(chassis);
  const front=(Math.max(body.endX,bumper?.endX ?? 0)-body.cx)*scale;
  const wall = new C.Body({mass:0,position:new C.Vec3(front+speed*1.25+1,0,0),
    shape:new C.Box(new C.Vec3(1,100,2)),collisionFilterGroup:2});
  world.addBody(wall);
  const events=[], frames=[];
  let step=0, release=false, piece;
  chassis.addEventListener('collide', e => {
    if(e.body!==wall || events.length) return;
    const hit = Math.abs(e.contact.getImpactVelocityAlongNormal());
    // Both shapes may reach the plane on one step. The leading edge hits first.
    const part = bumper && bumper.endX>body.endX ? 'bumper' : 'body';
    events.push({frame:step,type:'impact',part,speed:Math.round(hit*100)/100});
    release = part==='bumper' && hit+1e-6>=threshold;
  });
  const pose = b => [b.position.x,b.position.y,2*Math.atan2(b.quaternion.z,b.quaternion.w)];
  const record=()=>frames.push({body:pose(chassis),bumper:piece ? pose(piece) : null});
  record();
  for(step=1;step<=lastFrame;step++){
    world.step(1/fps);
    if(release) {
      release=false;
      const position=chassis.pointToWorldFrame(offset);
      chassis.removeShape(mount);
      piece = new C.Body({mass:10,shape:mount,position,quaternion:chassis.quaternion,
        linearDamping:.7,angularDamping:.65,collisionFilterGroup:4,collisionFilterMask:2});
      piece.linearFactor.set(1,1,0);
      piece.angularFactor.set(0,0,1);
      // A small scripted deflection makes the released part visible from above.
      piece.velocity.set(-speed*.18,-Math.min(4,speed*.3),0);
      piece.angularVelocity.z=5;
      world.addBody(piece);
      events.push({frame:step,type:'detach',part:'bumper'});
    }
    record();
  }
  return {frames,events,speed,threshold,scale,body,bumper,wall:wall.position.x-1};
}

export function inspectRun(run, frame) {
  integer(frame,0,lastFrame,'Frame');
  return {frame, fps, lastFrame, speed:run.speed, threshold:run.threshold, events:run.events,
    status: !run.bumper?'No bumper':run.frames[frame].bumper?'Detached':'Attached',
    pose:run.frames[frame], wall:run.wall, metresPerPixel:run.scale};
}
