import * as T from './assets/scene-runtime.js';

// Survey points in the source panorama: x, y at ground level, column width.
// The extra channel is the apparent height of one soldier at that bend.
// Follow the unoccupied roads on the valley plate. Each visible entrance
// starts beyond the frustum so that recycled rows cannot pop into the foreground.
const trails = [
  [[-160,796,218,149],[105,752,181,100],[410,711,121,71],[710,665,81,45],
   [881,633,65,35],[962,596,53,28],[866,556,43,23],[674,510,34,18],
   [480,468,31,14],[431,447,25,12],[589,408,21,10],[451,369,15,7],[493,353,8,4]],
  [[1510,961,230,129],[1253,804,176,91],[1046,740,126,67],[957,687,96,54],
   [1017,646,73,41],[1178,586,57,32],[1098,553,45,24],[941,514,32,17],
   [1040,481,26,13],[942,439,16,8],[976,426,11,6],[866,406,6,3]],
  [[2044,694,205,128],[1755,732,148,86],[1440,736,116,73],[1242,694,82,54],
   [1264,630,64,41],[1437,569,55,31],[1616,534,41,24],[1734,487,35,19],
   [1575,437,28,14],[1746,390,20,9],[1638,370,10,5]]
];
const W = 1881, H = 836, focal = 1050;
function surface(x,y) {
  const ridge = (cx,cy,rx,ry) => Math.exp(-(((x-cx)/rx)**2 + ((y-cy)/ry)**2));
  const relief = .22*ridge(1680,290,315,210) + .18*ridge(120,248,336,160)
    + .24*ridge(1360,405,190,115) + .23*ridge(370,518,247,114)
    + .11*ridge(764,465,142,69) + .28*ridge(714,820,193,83);
  return 1 / (.18 + Math.max(0,y-380)*.0023 + relief);
}
function project(x,y,depth,point) {
  return point.set((x-W/2)*depth,(H/2-y)*depth,-focal*depth);
}

const uniformsGLSL = `
  uniform float clockTime, gridMode, routeMode;
  uniform vec2 query;
  const float cell = 94.;
  float neighborhood(vec2 p) {
    vec2 offset = abs(floor(p / cell) - floor(query / cell));
    float edge = max(offset.x,offset.y);
    return edge < .5 ? 1. : (edge < 1.5 ? .46 : 0.);
  }
`;

function makeTerrain(texture, uniforms, small) {
  const geo = new T.PlaneGeometry(1,1,small?100:190,small?52:90);
  const {position,uv} = geo.attributes;
  const point = new T.Vector3();
  for (let i=0;i<position.count;i++) {
    const x=uv.getX(i)*W, y=(1-uv.getY(i))*H;
    project(x,y,surface(x,y),point);
    position.setXYZ(i,point.x,point.y,point.z);
  }
  // The illustration is a projective texture. The terrain itself has depth
  // and can be raycast to find the hovered 3D grid cell.
  return new T.Mesh(geo,new T.ShaderMaterial({
    uniforms:{...uniforms,panorama:{value:texture}}, side:T.DoubleSide,
    vertexShader:`
      varying vec3 world;
      void main(){
        world = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
      }`,
    fragmentShader: uniformsGLSL + `
      varying vec3 world;
      uniform sampler2D panorama;
      float lineGrid(vec2 p) {
        vec2 d=abs(fract(p-.5)-.5)/max(fwidth(p),vec2(.00001));
        return 1.-smoothstep(.15,1.25,min(d.x,d.y));
      }
      void main(){
        vec2 uv = .5 + world.xy * (1050./-world.z) / vec2(1881.,836.);
        vec3 c = texture2D(panorama,uv).rgb;
        float land = 1.-smoothstep(.43,.57,uv.y);
        float rim = smoothstep(.12,.64,c.b-c.r);
        float sweep = pow(.5+.5*cos(world.z*.007 + world.x*.002 + clockTime*1.75),8.);
        float flicker = .5+.5*sin(clockTime*1.4+uv.x*27.+sin(uv.y*30.+clockTime*.65)*2.);
        vec2 mesh = world.xz/54.;
        float wire = lineGrid(mesh);
        c += vec3(.015,.107,.23)*rim*(.5*flicker+1.25*sweep*wire*land);
        c += vec3(.01,.05,.12)*land*wire*(.08+.36*sweep);
        // Travelling haze over the valley, strongest around the horizon.
        c += vec3(.008,.05,.12)*exp(-abs(uv.y-.52)*12.)*flicker;
        c *= 1.-land*(.39*routeMode+.59*gridMode);
        vec2 g = world.xz*.966/cell;
        float nearCell=neighborhood(world.xz*.966);
        float radius = length(world.xz*.966-query);
        float scan = exp(-abs(radius - mod(clockTime*103.,300.))*.12);
        vec3 lines=vec3(.05,.58,1.)*lineGrid(g)*.72;
        lines += vec3(.04,.8,1.)*(nearCell*(.4+.32*lineGrid(g)) + scan*.78);
        lines += vec3(.1,.95,1.)*(1.-smoothstep(5.,10.,radius));
        c += gridMode*land*lines;
        gl_FragColor = vec4(c,1.);
      }`
  }));
}

// Arc-length samples keep the light runners, arrowheads and marching rows
// on the very same bend. Interpolate widths and unit heights independently.
function road(points) {
  const curve=new T.CatmullRomCurve3(points.map(([x,y])=>new T.Vector3(x,y,0)));
  const samples=[];
  let distance=0, ranks=0;
  for(let i=0;i<=(points.length-1)*48;i++){
    const t=i/48, k=Math.min(points.length-2,Math.floor(t));
    const p=curve.getPoint(t/(points.length-1));
    const tangent=curve.getTangent(t/(points.length-1));
    const mix=j=>points[k][j]+(points[k+1][j]-points[k][j])*(t-k);
    const height=mix(3);
    if(i){
      const last=samples[i-1];
      const len=Math.hypot(p.x-last.x,p.y-last.y);
      distance+=len;
      ranks+=len/(height*.41);
    }
    samples.push({x:p.x,y:p.y,dx:tangent.x,dy:tangent.y,width:mix(2),height,distance,ranks});
  }
  // Smooth the cross section across a full rank before applying the lane offset.
  // On hairpins an instantaneous normal would fold the inner files backwards.
  for(let i=0;i<samples.length;i++){
    const sample=samples[i];
    let lo=i,hi=i;
    while(lo>0 && sample.distance-samples[lo].distance<sample.width)lo--;
    while(hi<samples.length-1 && samples[hi].distance-sample.distance<sample.width)hi++;
    const a=samples[lo], b=samples[hi], span=b.distance-a.distance;
    sample.dx=(b.x-a.x)/span;
    sample.dy=(b.y-a.y)/span;
  }
  return {samples,ranks};
}

function ribbons(roads, uniforms){
  const vertices=[],coords=[],indices=[], v=new T.Vector3();
  roads.forEach(({samples},id)=>{
    samples.forEach((s,i)=>{
      const base=vertices.length/3, half=Math.max(8,s.width*.84);
      for(const sign of [-1,1]){
        const x=s.x-s.dy*half*sign, y=s.y+s.dx*half*sign*.69-s.height*.24;
        project(x,y,surface(x,y)*.986,v);
        vertices.push(v.x,v.y,v.z);
        coords.push(sign,s.distance,Math.min(1,s.distance/85,(samples.at(-1).distance-s.distance)/95),half);
      }
      if(i)indices.push(base-2,base-1,base,base-1,base+1,base);
    });
  });
  const geo=new T.BufferGeometry();
  geo.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  geo.setAttribute('track',new T.Float32BufferAttribute(coords,4));
  geo.setIndex(indices);
  const mesh=new T.Mesh(geo,new T.ShaderMaterial({
    uniforms,transparent:true,blending:T.AdditiveBlending,depthTest:false,depthWrite:false,side:T.DoubleSide,forceSinglePass:true,
    vertexShader:`
      attribute vec4 track;
      varying vec4 lane;
      void main(){ lane=track; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
    fragmentShader: uniformsGLSL + `
      varying vec4 lane;
      void main(){
        float crossDist=abs(lane.x)*lane.w;
        float s=lane.y-clockTime*86.;
        float pulse=fract(-s/215.);
        float beam=exp(-crossDist*.25)+.47*exp(-crossDist*.055);
        float head=exp(-pulse*9.)*smoothstep(0.,.02,pulse)+.7*exp(-abs(fract(.5+pulse)-.5)*54.);
        float energy = beam*(.10+head*.87);
        float edge=abs(abs(lane.x)-.69)*lane.w;
        float path=exp(-edge*.63)*.48+exp(-edge*.16)*.15;
        float arrow=abs(mod(s*.72+60.+crossDist*1.16,120.)-60.);
        float tip=(1.-smoothstep(1.,3.5,arrow))*(1.-smoothstep(.31,.45,abs(lane.x)));
        float line=(1.-smoothstep(.35,1.9,crossDist))*.84;
        float endFade=1.-smoothstep(.75,1.,abs(lane.x));
        float fade=lane.z*smoothstep(0.,26.,lane.w);
        float bright=fade*(energy*(.62+routeMode*.62)+routeMode*(tip*1.42+line*.76+path))*(1.-gridMode*.94);
        vec3 hue=mix(vec3(.045,.41,1.),vec3(.18,.94,1.),routeMode);
        gl_FragColor=vec4(hue*bright*endFade,1.);
      }`
  }));
  mesh.renderOrder=3;
  return mesh;
}

// One faceted miniature, with separate pivot groups for the stride, arms and pennant.
function infantryGeometry(lightweight) {
  const vertices=[],parts=[];
  function tri(a,b,c,part){
    vertices.push(...a,...b,...c); parts.push(part,part,part);
  }
  function lathe(part, x, z, rings, sides=6) {
    let prev;
    for(const [y,rx,rz] of rings){
      const next=Array.from({length:sides},(_,i)=>{
        const a=(i+.5)*Math.PI*2/sides;
        return [x+rx*Math.sin(a),y,z+rz*Math.cos(a)];
      });
      if(prev)for(let i=0;i<sides;i++){
        const j=(i+1)%sides;
        tri(prev[i],prev[j],next[i],part);
        if(rx)tri(prev[j],next[j],next[i],part);
      }
      prev=next;
    }
  }
  if(lightweight){
    for(const side of [-1,1]){
      lathe(side,.095*side,0,[[0,.07,.08],[.4,.085,.09]],3);
      lathe(2*side,.206*side,0,[[.4,.046,.065],[.69,.084,.105],[.74,0,0]],3);
    }
    lathe(0,0,0,[[.22,.22,.15],[.69,.232,.17],[.81,0,0]],5);
    lathe(3,0,0,[[.765,.14,.135],[.92,.124,.12],[1,0,0]],5);
  }else{
    for(const side of [-1,1]){
      lathe(side,.09*side,0,[[0,.064,.084],[.43,.083,.09]],4);
      lathe(side*2,.213*side,0,[[.38,.053,.068],[.68,.094,.102],[.75,0,0]],5);
    }
    lathe(0,0,0,[[.20,.244,.18],[.54,.184,.154],[.71,.25,.15],[.805,.1,.095]]);
    lathe(3,0,0,[[.757,.132,.123],[.87,.144,.15],[.964,.094,.1],[1,0,0]]);
  }
  // All instances carry the same spear in their left hand, including standard bearers.
  const gripX=-.239;
  lathe(7,gripX,0,[[.105,.014,.014],[1.23,.014,.014]],lightweight?3:4);
  lathe(8,gripX,0,[[1.20,.019,.019],[1.269,.055,.038],[1.436,0,0]],4);
  // The standard is separate, in the right hand.
  lathe(4,.27,0,[[.36,.017,.017],[1.58,.017,.017],[1.69,0,0]],4);
  const folds=lightweight?2:6;
  for(let i=0;i<folds;i++){
    const a=.27+i*.65/folds, b=a+.65/folds;
    tri([a,1.15,0],[b,1.15,0],[a,1.53,0],5);
    tri([a,1.53,0],[b,1.15,0],[b,1.53,0],5);
  }
  // Overlapping shoulder mantle, back folds and swept hem of the cape.
  for(const side of [-1,1]){
    const neck=[0,.786,.11], shoulder=[.22*side,.69,.102];
    const fold=[.13*side,.46,.198], hem=[.297*side,.18,.288];
    tri(neck,shoulder,fold,6);
    tri(shoulder,hem,fold,6);
    tri(neck,fold,[0,.19,.34],6);
    tri(fold,hem,[0,.19,.34],6);
  }
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(vertices,3));
  g.setAttribute('part',new T.Float32BufferAttribute(parts,1));
  g.computeVertexNormals();
  return g;
}

// A single instanced draw for soft contact shadows. Reuse the exact
// transform buffer of the infantry, including camera parallax and stride.
function footShadows(troops,uniforms){
  const material=new T.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,
    vertexShader:`
      varying vec2 offset;
      void main(){
        offset=position.xy*2.;
        vec4 center=viewMatrix*instanceMatrix[3];
        float height=length(instanceMatrix[1].xyz);
        center.xy+=height*(offset*vec2(.5,.135)+vec2(.035,-.004));
        gl_Position=projectionMatrix*center;
      }`,
    fragmentShader:uniformsGLSL+`
      varying vec2 offset;
      void main(){
        float occlusion=1.-smoothstep(.07,1.,length(offset));
        gl_FragColor=vec4(.001,.009,.051,occlusion*.88*(1.-.8*max(gridMode,routeMode)));
      }`
  });
  const shadow=new T.InstancedMesh(new T.PlaneGeometry(1,1),material,troops.count);
  shadow.instanceMatrix=troops.instanceMatrix;
  shadow.frustumCulled=false;
  shadow.renderOrder=-1;
  return shadow;
}

function army(roads,uniforms,small,software){
  const geometry=infantryGeometry(software);
  const density = software ? .67 : small ? .70 : .74;
  let count=0;
  const traits=[];
  roads.forEach((r,id)=>{
    r.rows=Math.round(r.ranks*density);
    r.cols = software ? 3 : small ? 4 : 5;
    for(let j=0;j<r.rows;j++)for(let i=0;i<r.cols;i++){
      const banner= j%6===2 && i===r.cols-1;
      traits.push(j*.8+i*1.77,id===2||i<r.cols*.35?1:0,banner?1:0);
      count++;
    }
  });
  geometry.setAttribute('traits',new T.InstancedBufferAttribute(new Float32Array(traits),3));
  const mat=new T.ShaderMaterial({
    uniforms,side:T.DoubleSide,transparent:true,forceSinglePass:true,
    vertexShader:uniformsGLSL+`
      attribute vec3 traits;
      attribute float part;
      varying vec4 tint;
      void main(){
        vec3 p=position;
        float cycle=clockTime*7.45+traits.x;
        float stepPhase=sin(cycle);
        if(abs(part)==1.){
          p.z+=part*stepPhase*(.43-p.y)*.52;
          p.y+=max(0.,part*cos(cycle))*(.43-p.y)*.21;
        }else{
          p.y+=.023*cos(2.*cycle);
          p.x+=.018*stepPhase;
          // Keep the shaft attached to the hand through the whole stride.
          if(part==-2.) p.z+=stepPhase*(.73-position.y)*.20;
          if(part==2. && traits.z==0.) p.z-=stepPhase*(.73-position.y)*.38;
          if(part==7. || part==8.){
            float lever=position.y-.44;
            p.z+=stepPhase*.058-lever*(.105+.034*cos(cycle));
            p.x-=lever*(.055+.036*sin(traits.x)+.014*stepPhase);
          }
        }
        if(part==6.){
          float hem=1.-smoothstep(.18,.76,p.y);
          p.z+=hem*(.042*sin(cycle*.55+p.x*6.)+.04);
          p.x+=hem*.045*cos(cycle*.5);
        }
        if(part==5.){
          float f=p.x-.27;
          p.x+=f*.32;
          p.z+=sin(f*10.-clockTime*5.+traits.x)*f*.26;
          p.y+=sin(f*7.-clockTime*4.5+traits.x)*f*.14-f*.19;
        }
        if((part==4. || part==5.) && traits.z==0.)p=vec3(0.);
        vec3 n=normalize(mat3(instanceMatrix)*normal);
        float diffuse=max(0.,dot(n,normalize(vec3(-.75,.82,.14))));
        float rim=pow(1.-abs(n.z),2.)*.8;
        vec3 dark=mix(vec3(.049,.15,.41),vec3(.008,.055,.275),traits.y);
        vec3 light=mix(vec3(.83,1.04,1.38),vec3(.07,.44,1.45),traits.y);
        float illum=.045+diffuse*.59+rim*.8;
        illum*=smoothstep(.035,.68,p.y);
        if(part==0.)illum*=.64;
        if(part==3.)illum+=smoothstep(.88,.97,p.y)*.52;
        if(part==3.)illum+=.08;
        if(part==6.)illum=.025+abs(n.x)*.32+smoothstep(.64,.76,p.y)*.26;
        if(part==4.)illum=.92;
        if(part==5.){light=vec3(.06,.37,1.);illum=.64+.35*sin(p.x*9.-clockTime*5.);}
        vec3 color=mix(dark,light,illum);
        color+=vec3(.22,.42,.69)*smoothstep(.6,.96,position.y)*max(-n.x,0.);
        if(part==4.)color=vec3(.48,.71,1.);
        if(part==5.)color=vec3(.025,.245,1.)*(.93+.38*sin(p.x*8.-clockTime*5.));
        vec3 root=instanceMatrix[3].xyz;
        float selected=neighborhood(root.xz);
        color+=vec3(.09,.42,.88)*pow(.5+.5*cos(root.z*.012+clockTime*2.),6.)*illum;
        float size=length(instanceMatrix[1].xyz)*1050./-root.z;
        float distanceFade=smoothstep(5.,26.,size);
        color+=vec3(.12,.29,.55)*(1.-distanceFade);
        color+=vec3(.36,.48,.73)*smoothstep(.72,.98,p.y)*pow(abs(n.x),3.);
        if(part==7.)color=mix(vec3(.05,.17,.46),vec3(.51,.8,1.),.24+.66*diffuse);
        if(part==8.){
          float glint=.5+.5*cos(clockTime*2.3+traits.x);
          color=mix(vec3(.22,.52,.94),vec3(.93,1.,1.),clamp(diffuse+glint*.35,0.,1.));
          color+=vec3(.27,.28,.31)*smoothstep(1.27,1.43,position.y);
        }
        color=mix(color,vec3(.09,.94,1.)*(.65+.62*illum),gridMode*min(1.,selected*1.7));
        float alpha=mix(1.,.35,routeMode);
        alpha=mix(alpha,.14+.86*min(1.,selected*2.),gridMode);
        // Let the last few rows dissolve into the distant mist.
        alpha*=smoothstep(3.,6.,size);
        tint=vec4(color,alpha);
        gl_Position=projectionMatrix*viewMatrix*instanceMatrix*vec4(p,1.);
      }`,
    fragmentShader:`varying vec4 tint; void main(){gl_FragColor=tint;}`
  });
  const mesh=new T.InstancedMesh(geometry,mat,count);
  mesh.frustumCulled=false;
  const pos=new T.Vector3();
  const matrices=mesh.instanceMatrix.array;
  function march(time){
    let base=0;
    for(const {samples,rows,cols,ranks} of roads){
      const phase=(time*1.75/rows*density)%1;
      let index=1;
      for(let row=0;row<rows;row++){
        const rank=(row/rows+phase)%1*ranks;
        if(rank<samples[index-1].ranks)index=1;
        while(index<samples.length-1 && samples[index].ranks<rank)index++;
        const a=samples[index-1],b=samples[index];
        const f=(rank-a.ranks)/(b.ranks-a.ranks);
        const lerp=k=>a[k]+(b[k]-a[k])*f;
        const cx=lerp('x'),cy=lerp('y'),dx=lerp('dx'),dy=lerp('dy');
        const width=lerp('width'),height=lerp('height');
        const turn=-dx*.91,cos=Math.cos(turn),sin=Math.sin(turn);
        for(let col=0;col<cols;col++){
          const offset=((col+.5)/cols-.5)*width;
          const stagger=height*((col%2)*.17+.038*Math.sin(row*5+col));
          const x=cx-dy*offset+dx*stagger, y=cy+dx*offset*.69+dy*stagger;
          const d=surface(x,y)*.966;
          project(x,y,d,pos);
          const scale=height*d*(.94+.065*Math.sin(row*5+col));
          const j=base+16*(row*cols+col);
          matrices[j]=cos*scale; matrices[j+2]=-sin*scale;
          matrices[j+5]=scale;
          matrices[j+8]=sin*scale; matrices[j+10]=cos*scale;
          matrices[j+12]=pos.x; matrices[j+13]=pos.y; matrices[j+14]=pos.z;
        }
      }
      base+=rows*cols*16;
    }
    mesh.instanceMatrix.needsUpdate=true;
  }
  return {mesh,march};
}

function motes(uniforms,small){
  const g=new T.BufferGeometry(),xyz=[];
  for(let i=0;i<(small?65:225);i++){
    const p=project(Math.random()*W,190+Math.random()*690,.57+Math.random()*1.2,new T.Vector3());
    xyz.push(p.x,p.y,p.z);
  }
  g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
  const dust=new T.Points(g,new T.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,blending:T.AdditiveBlending,
    vertexShader:`
      uniform float clockTime;
      varying float glow;
      void main(){
        vec3 p=position;
        p.y=mod(p.y+690.+clockTime*(10.+6.*sin(p.x)),930.)-690.;
        p.x+=sin(p.z+clockTime*.9)*21.;
        vec4 view=modelViewMatrix*vec4(p,1.);
        glow=(.44+.38*sin(p.z+clockTime*2.))*smoothstep(-245.,-30.,-p.y);
        gl_Position=projectionMatrix*view;
        gl_PointSize=clamp(6500./-view.z,2.,12.);
      }`,
    fragmentShader:`
      varying float glow;
      void main(){
        float d=length(gl_PointCoord-.5);
        gl_FragColor=vec4(.34,.84,1.,glow*(exp(-d*8.)+.8*exp(-d*24.)));
      }`
  }));
  dust.renderOrder=4;
  return dust;
}

export async function startBattlefield(hero, motion){
  const canvas=hero.querySelector('canvas'), terrainPlate=hero.querySelector('.hero-art');
  const mobile=matchMedia('(max-width: 760px)').matches || navigator.deviceMemory<=2;
  const gl=canvas.getContext('webgl2',{antialias:!mobile,alpha:false,powerPreference:'high-performance'});
  if(!gl)throw new Error('WebGL 2 unavailable');
  const debug=gl.getExtension('WEBGL_debug_renderer_info');
  const software=debug && /swiftshader|llvmpipe|software/i.test(gl.getParameter(debug.UNMASKED_RENDERER_WEBGL));
  const small=mobile||software;
  const renderer=new T.WebGLRenderer({canvas,context:gl,antialias:!mobile,alpha:false,powerPreference:'high-performance'});
  const scene=new T.Scene(), camera=new T.PerspectiveCamera(42,2.25,10,9000);
  const pointer=new T.Vector2(), target=new T.Vector2(), ray=new T.Raycaster();
  const uniforms={
    clockTime:{value:0}, gridMode:{value:0}, routeMode:{value:0},
    query:{value:new T.Vector2()}
  };
  await terrainPlate.decode();
  const tex=new T.Texture(terrainPlate);
  tex.minFilter=T.LinearFilter; tex.generateMipmaps=false; tex.needsUpdate=true;
  const ground=makeTerrain(tex,uniforms,small);
  const roads=trails.map(road), troops=army(roads,uniforms,small,software);
  scene.add(ground,footShadows(troops.mesh,uniforms),troops.mesh,ribbons(roads,uniforms),motes(uniforms,small));

  let visible=true, lost=false, frame=0, last=0, elapsed=0, slow=0, auto=true, dirty=true;
  let ratio=Math.min(devicePixelRatio,software?1:small?1.25:1.6);
  function resize(){
    const width=hero.clientWidth, height=hero.clientHeight;
    const aspect=width/height;
    camera.aspect=aspect<1?aspect*1.24:aspect;
    const span=Math.min(H,W/camera.aspect)*.965;
    camera.fov=360/Math.PI*Math.atan(span/(2*focal));
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(ratio,Math.sqrt(2200000/(width*height))));
    renderer.setSize(width,height,false);
    dirty=true;
    wake();
  }
  function wake(){
    if(!frame && visible && !lost && !document.hidden)frame=requestAnimationFrame(draw);
  }
  function draw(now){
    frame=0;
    if(!visible||lost||document.hidden)return;
    const dt=last?Math.min(.25,(now-last)/1000):.016;
    last=now;
    const still=motion.reduced;
    if(!still)elapsed+=dt;
    const ease=still?1:1-Math.exp(-dt*6);
    const grid=uniforms.gridMode, routes=uniforms.routeMode;
    grid.value+=((hero.dataset.view==='grid'?1:0)-grid.value)*ease;
    routes.value+=((hero.dataset.view==='routes'?1:0)-routes.value)*ease;
    uniforms.clockTime.value=elapsed;
    pointer.lerp(target,ease);
    const x=still?0:pointer.x*31+Math.sin(elapsed*.42)*8;
    const y=still?0:pointer.y*15+Math.sin(elapsed*.52)*3;
    camera.position.set(x,y,still?0:-motion.scroll*111-grid.value*30-routes.value*20);
    camera.lookAt(0,0,-2400);
    camera.updateMatrixWorld();
    if(grid.value>.005){
      if(auto && hero.dataset.view==='grid')target.set(.24*Math.sin(elapsed*.7),-.49+.11*Math.cos(elapsed*.8));
      ray.setFromCamera(target,camera);
      const hit=ray.intersectObject(ground,false)[0];
      if(hit)uniforms.query.value.set(hit.point.x*.966,hit.point.z*.966);
    }
    troops.march(elapsed);
    renderer.render(scene,camera);
    if(!hero.classList.contains('rendered'))hero.classList.add('rendered');
    if(!still){
      if(!dirty && elapsed>1.5)slow=Math.max(0,slow+(dt>(software ? .12 : .045)?1:-.3));
      if(slow>22 && ratio>.76){ratio=Math.max(.75,ratio*.74);slow=0;resize();}
      dirty=false;
      wake();
    }
  }
  function aim(event){
    if(event.target.closest('button'))return;
    const rect=hero.getBoundingClientRect();
    target.set((event.clientX-rect.left)*2/rect.width-1,1-(event.clientY-rect.top)*2/rect.height);
    auto=hero.dataset.view==='grid' && target.y>-.015;
    wake();
  }
  hero.addEventListener('pointermove',aim);
  hero.addEventListener('pointerdown',aim);
  hero.addEventListener('pointerleave',event=>{
    if(event.pointerType!=='touch'){auto=true;target.set(0,0);}
  });
  hero.addEventListener('viewchange',()=>{auto=true;target.set(0,0);wake();});
  new ResizeObserver(resize).observe(hero);
  new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;last=0;wake();}).observe(hero);
  document.addEventListener('visibilitychange',()=>{last=0;wake();});
  canvas.addEventListener('webglcontextlost',()=>{lost=true;hero.classList.remove('rendered');hero.classList.add('static-view');});
  canvas.addEventListener('webglcontextrestored',()=>{lost=false;hero.classList.remove('static-view');tex.needsUpdate=true;resize();});
  resize();
}

