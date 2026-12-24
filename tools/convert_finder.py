# Turns NanoDet-Plus (ONNX, Apache-2.0) into a TensorFlow.js graph model with 16-bit weights, so Human's own copy of TensorFlow.js can run it.
#   python tools/convert_finder.py nanodet-plus-m-1.5x_416.onnx app/src/main/assets/www/models nanodet
# The .onnx is in the v1.0.0-alpha-1 release of github.com/RangiLyu/nanodet. Needs numpy and onnx.
import sys,json,hashlib,numpy as np,onnx
from onnx import numpy_helper as nh
src,out,name=sys.argv[1:4];m=onnx.shape_inference.infer_shapes(onnx.load(src));g=m.graph
K={i.name:nh.to_array(i) for i in g.initializer}
shp={v.name:[d.dim_value for d in v.type.tensor_type.shape.dim] for v in [*g.value_info,*g.input,*g.output]}
A=lambda n:{x.name:onnx.helper.get_attribute_value(x) for x in n.attribute}
for n in g.node:
    if n.op_type=='Constant':K[n.output[0]]=nh.to_array(A(n)['value'])
nodes=[];weights=[];data=[];users={}
for n in g.node:
    for i in n.input:users.setdefault(i,[]).append(n)
T=lambda t:{'type':t};I=lambda v:{'i':str(int(v))};B=lambda b:{'b':b};S=lambda s:{'s':__import__('base64').b64encode(s.encode()).decode()};LI=lambda l:{'list':{'i':[str(int(x)) for x in l]}}
F='DT_FLOAT';N='DT_INT32';cache={}
def const(a,tag):
    a=np.asarray(a);key=(a.dtype.str,a.shape,a.tobytes())
    if key in cache:return cache[key]
    nm=f'{tag}{len(weights)}';fl=a.dtype.kind=='f'
    nodes.append({'name':nm,'op':'Const','attr':{'dtype':T(F if fl else N),'value':{'tensor':{'dtype':F if fl else N,'tensorShape':{'dim':[{'size':str(d)} for d in a.shape]}}}}})
    w={'name':nm,'shape':list(a.shape),'dtype':'float32' if fl else 'int32'}
    if fl:w['quantization']={'dtype':'float16','original_dtype':'float32'};b=a.astype('<f2').tobytes()
    else:b=a.astype('<i4').tobytes()
    weights.append(w);data.append(b);cache[key]=nm;return nm
def op(nm,o,inp,**at):nodes.append({"name":nm,"op":o,"input":inp,"attr":{"T":T(F),**at}});return nm
R={}  # onnx name -> our name (channels last)
inp=g.input[0].name;nodes.append({'name':'image','op':'Placeholder','attr':{'dtype':T(F),'shape':{'shape':{'dim':[{'size':str(d)} for d in (1,shp[inp][2],shp[inp][3],3)]}}}});R[inp]='image'
skip=set();fuse={};pre={}
for n in g.node:
    if n.op_type=='Conv':
        u=users.get(n.output[0],[])
        if len(u)==1 and u[0].op_type=='LeakyRelu':fuse[n.output[0]]=(u[0].output[0],A(u[0])['alpha'])
nhwc=lambda s:[s[0],s[2],s[3],s[1]]
for n in g.node:
    a=A(n);t=n.op_type;o=n.output[0];x=n.input[0] if n.input else None
    if t=='Constant' or o in skip:continue
    if t=='Conv':
        w=K[n.input[1]];st=a['strides'];pd=a['pads'];k=a['kernel_shape'];i=R[x];pad='SAME'
        assert pd[0]==(k[0]-1)//2 and len(set(pd))==1
        if st[0]>1 and pd[0]:i=op(o+'/pad','PadV2',[i,const(np.array([[0,0],[pd[0]]*2,[pd[0]]*2,[0,0]],np.int32),'p'),const(np.float32(0),'z')]);pad='VALID'
        dw=a['group']>1
        if dw:assert a['group']==w.shape[0] and w.shape[1]==1
        w=w.transpose(2,3,0,1) if dw else w.transpose(2,3,1,0)
        res,al=fuse.get(o,(o,None));al2=al if not dw else None;fo=['BiasAdd']+(['LeakyRelu'] if al2 else [])  # TensorFlow.js ignores leakyrelu_alpha on depthwise ones, and gives NaN.
        op('n'+res+('/c' if dw and al else ''),'FusedDepthwiseConv2dNative' if dw else '_FusedConv2D',[i,const(w,'w'),const(K[n.input[2]],'b')],strides=LI([1,*st,1]),padding=S(pad),data_format=S('NHWC'),dilations=LI([1,1,1,1]),num_args=I(1),
           fused_ops={'list':{'s':[S(f)['s'] for f in fo]}},leakyrelu_alpha={'f':float(al2 or .2)},epsilon={'f':0.0})
        if dw and al:op('n'+res,'LeakyRelu',['n'+res+'/c'],alpha={'f':float(al)})
        R[res]='n'+res;skip.add(res)
    elif t=='LeakyRelu':raise SystemExit('unfused')
    elif t=='MaxPool':
        i=op(o+'/pad','PadV2',[R[x],const(np.array([[0,0],[1,1],[1,1],[0,0]],np.int32),'p'),const(np.float32(-1e4),'z')])
        R[o]=op('n'+o,'MaxPool',[i],ksize=LI([1,3,3,1]),strides=LI([1,2,2,1]),padding=S('VALID'),data_format=S('NHWC'))
    elif t=='Concat':
        L=[R[i] for i in n.input];ax=a['axis'];ax={1:3}[ax] if len(shp[o])==4 else {2:1}[ax]
        R[o]=op('n'+o,'ConcatV2',L+[const(np.int32(ax),'x')],N=I(len(L)))
    elif t=='Reshape':
        s=shp[o]
        if len(s)==5:  # Channel shuffle: groups of channels, swapped and flattened again.
            tr=users[o][0];r2=users[tr.output[0]][0];assert tr.op_type=='Transpose' and A(tr)['perm']==[0,2,1,3,4] and r2.op_type=='Reshape'
            b,G,c,h,w=s;q=op(o+'/a','Reshape',[R[x],const(np.array([h*w,G,c],np.int32),'s')]);q=op(o+'/b','Transpose',[q,const(np.array([0,2,1],np.int32),'s')],Tperm=T(N))
            R[r2.output[0]]=op('n'+r2.output[0],'Reshape',[q,const(np.array([1,h,w,G*c],np.int32),'s')]);skip|={tr.output[0],r2.output[0]}
        else:assert len(s)==3;R[o]=op('n'+o,'Reshape',[R[x],const(np.array([1,-1,s[1]],np.int32),'s')])
    elif t=='Slice':
        s0,e,ax=[int(K[i].ravel()[0]) for i in n.input[1:4]];assert ax==1;C=shp[x][1];e=min(e,C)
        R[o]=op('n'+o,'Slice',[R[x],const(np.array([0,0,0,s0],np.int32),'s'),const(np.array([-1,-1,-1,e-s0],np.int32),'s')],Index=T(N))
    elif t=='Resize':
        h,w=shp[o][2:];R[o]=op('n'+o,'ResizeBilinear',[R[x],const(np.array([h,w],np.int32),'s')],align_corners=B(False),half_pixel_centers=B(True))
    elif t=='Add':
        i=[const(K[q],'k') if q in K else R[q] for q in n.input];assert not any(q in K and K[q].size>1 for q in n.input);R[o]=op('n'+o,'AddV2',i)
    elif t=='Split':
        c0=0
        for q,c in zip(n.output,a['split']):R[q]=op('n'+q,'Slice',[R[x],const(np.array([0,0,0,c0],np.int32),'s'),const(np.array([-1,-1,-1,c],np.int32),'s')],Index=T(N));c0+=c
    elif t=='Sigmoid':R[o]=op('n'+o,'Sigmoid',[R[x]])
    elif t=='Transpose':assert a['perm']==[0,2,1];R[o]=R[x]
    else:raise SystemExit(t)
end=R[g.output[0].name];op('out','Identity',[end]);raw=b''.join(data)
json.dump({'format':'graph-model','generatedBy':f'convert_finder.py from {src.split("/")[-1]} (NanoDet, Apache-2.0)',"convertedBy":"convert_finder.py",'signature':{'inputs':{'image':{'name':'image','dtype':F}},'outputs':{'out':{'name':'out','dtype':F}}},
  'modelTopology':{'node':nodes,'library':{},'versions':{'producer':1}},'weightsManifest':[{'paths':[name+'.bin'],'weights':weights}]},open(f'{out}/{name}.json','w'),separators=(',',':'))
open(f'{out}/{name}.bin','wb').write(raw);print(len(nodes),len(raw),hashlib.sha256(raw).hexdigest())
