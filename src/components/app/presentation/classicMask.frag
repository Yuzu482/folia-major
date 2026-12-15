#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
uniform usampler2D glyph;
uniform vec4 clockEnergy;
uniform float aspect;
uniform vec4 poses[241];
uniform float bars[24];
out vec4 color;

float coverage(ivec2 p) {
    return float(texelFetch(glyph, clamp(p, ivec2(0), ivec2(1199,799)), 0).r) / 255.;
}

// Match the independent Metal window's aurora, lift, light and spectrum pass.
void main() {
    vec2 point = vec2(gl_FragCoord.x, 800. - gl_FragCoord.y);
    vec2 v = point / vec2(1200,800);
    float t = clockEnergy.x * .21;
    float a = v.y - .29 - .16*sin(4.2*v.x+t) - .055*cos(9.*v.x-t*.7);
    float b = v.y - .78 - .17*cos(4.7*v.x-t*.83);
    vec2 delta = v - vec2(.21+.14*cos(t), .27);
    vec3 c = vec3(.029,.046,.104) + exp(-7.*dot(delta,delta))*vec3(.025,.18,.24);
    c += vec3(.03,.49,.44)*(.38+.4*clockEnergy.y+.2*clockEnergy.w)*(exp(-19.*a*a)+.25*exp(-510.*a*a));
    c += vec3(.43,.17,.53)*(.43+.36*clockEnergy.z)*exp(-17.*b*b);
    c *= .53+.47*smoothstep(0.,.45,abs(v.y-.49));
    vec2 fit = max(vec2(aspect,1./aspect),vec2(1.));
    ivec2 p = ivec2((point-vec2(600,400))*fit+vec2(600,400));
    if (p.x<0 || p.x>=1200 || p.y<0 || p.y>=800) {
        color = vec4(c,1.);
        return;
    }
    uint id = texelFetch(glyph,p,0).g;
    vec4 w = poses[min(id,240u)];
    ivec2 pos = p + ivec2(0,round(w.x));
    vec3 ink = mix(vec3(.55,.62,.72),vec3(.98,.98,1.),w.y);
    if (w.z > 0.) {
        float light = 0.;
        for(int i=-3;i<=3;i++) for(int j=-3;j<=3;j++) {
            light += coverage(pos+ivec2(i,j)*2);
        }
        c += vec3(.08,.45,.38)*light*(w.z/49.);
        ink = vec3(.7,1.,.9);
    }
    if(p.x>=530 && p.x<674 && (p.x-530)%6<3 && float(abs(p.y-115))<bars[(p.x-530)/6]*14.) c+=vec3(.5,.85,.8);
    color = vec4(mix(c,ink,coverage(pos)*w.w),1.);
}
