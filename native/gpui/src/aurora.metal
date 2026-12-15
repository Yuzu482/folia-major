#include <metal_stdlib>
using namespace metal;

// A static Core Text mask and a per-word clock drive the same Metal surface as the background.
float3 pixel(int2 p, constant float4 &params, device const uchar2 *mask, constant float4 *words, constant float *bars) {
    float2 v=(float2(p)+0.5)/float2(1200,800);
    float t=params.x*.21, bass=params.y, voice=params.z, beat=params.w;
    float a=v.y-.29-.16*sin(4.2*v.x+t)-.055*cos(9.*v.x-t*.7);
    float b=v.y-.78-.17*cos(4.7*v.x-t*.83);
    float halo=exp(-7.*dot(v-float2(.21+.14*cos(t),.27),v-float2(.21+.14*cos(t),.27)));
    float3 c=float3(.029,.046,.104)+halo*float3(.025,.18,.24);
    c+=float3(.03,.49,.44)*(.38+.4*bass+.2*beat)*(exp(-19.*a*a)+.25*exp(-510.*a*a));
    c+=float3(.43,.17,.53)*(.43+.36*voice)*exp(-17.*b*b);
    c*=.53+.47*smoothstep(0.,.45,abs(v.y-.49));
    // Extend the background to the viewport but preserve the text's aspect ratio.
    float aspect=bars[24];
    float2 fit=max(float2(aspect,1./aspect),float2(1.));
    p=int2((float2(p)+0.5-float2(600,400))*fit+float2(600,400));
    if (p.x<0 || p.x>=1200 || p.y<0 || p.y>=800) return c;
    int ix=p.x+1200*p.y;
    int id=mask[ix].y;
    float4 w=words[id];
    int pos=clamp(ix+int(round(w.x))*1200,0,959999);
    float alpha=float(mask[pos].x)/255.;
    float3 ink=mix(float3(.55,.62,.72),float3(.98,.98,1.),w.y);
    if(w.z>0.){
        float light=0.;
        for(int i=-3;i<=3;i++) for(int j=-3;j<=3;j++){
            light+=float(mask[clamp(pos+i*2400+j*2,0,959999)].x);
        }
        c+=float3(.08,.45,.38)*light*(w.z/(49.*255.));
        ink=float3(.7,1.,.9);
    }
    if(p.x>=530 && p.x<674 && (p.x-530)%6<3 && abs(p.y-115)<bars[(p.x-530)/6]*14.)c+=float3(.5,.85,.8);
    return mix(c,ink,alpha*w.w);
}
kernel void aurora(texture2d<float, access::write> y [[texture(0)]],
                   texture2d<float, access::write> uv [[texture(1)]],
                   constant float4 &params [[buffer(0)]],device const uchar2 *mask [[buffer(1)]],
                   constant float4 *words [[buffer(2)]],constant float *bars [[buffer(3)]],
                   uint2 p [[thread_position_in_grid]]) {
    if(p.x>=uv.get_width()||p.y>=uv.get_height())return;
    float3 sum=0.;
    for(uint j=0;j<2;j++)for(uint i=0;i<2;i++){
        uint2 q=2*p+uint2(i,j);
        float3 c=pixel(int2(q),params,mask,words,bars);
        sum+=c*.25;
        y.write(float4(dot(c,float3(.299,.587,.114))),q);
    }
    float l=dot(sum,float3(.299,.587,.114));
    uv.write(float4(.5+(sum.b-l)*.564,.5+(sum.r-l)*.713,0,1),p);
}

// Chromium imports a single BGRA IOSurface. Keep full colour resolution for text.
kernel void embedded(texture2d<float, access::write> output [[texture(0)]],
                     constant float4 &params [[buffer(0)]], device const uchar2 *mask [[buffer(1)]],
                     constant float4 *words [[buffer(2)]], constant float *bars [[buffer(3)]],
                     uint2 p [[thread_position_in_grid]]) {
    if (p.x < output.get_width() && p.y < output.get_height())
        output.write(float4(pixel(int2(p),params,mask,words,bars),1.),p);
}
