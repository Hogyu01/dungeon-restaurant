import sys
from PIL import Image, ImageDraw, ImageFilter
S=1024
img=Image.new("RGBA",(S,S),(0,0,0,0))
d=ImageDraw.Draw(img)
# backdrop: rounded square, dungeon stone gradient
bg=Image.new("RGBA",(S,S))
for y in range(S):
    t=y/S
    c=(int(42+20*t),int(28+10*t),int(58-10*t),255)
    ImageDraw.Draw(bg).line([(0,y),(S,y)],fill=c)
mask=Image.new("L",(S,S),0); ImageDraw.Draw(mask).rounded_rectangle([24,24,S-24,S-24],radius=190,fill=255)
img.paste(bg,(0,0),mask)
# stone arch
d.rounded_rectangle([170,150,854,900],radius=330,fill=(24,16,32,255))
for i,r in enumerate(range(0,6)):
    pass
# warm glow
glow=Image.new("RGBA",(S,S),(0,0,0,0)); g=ImageDraw.Draw(glow)
g.ellipse([250,380,774,880],fill=(255,150,60,150))
glow=glow.filter(ImageFilter.GaussianBlur(70)); img.alpha_composite(glow)
d=ImageDraw.Draw(img)
# flames
def flame(cx,base,w,h,col):
    d.polygon([(cx-w,base),(cx-w*0.6,base-h*0.55),(cx-w*0.15,base-h*0.75),(cx,base-h),(cx+w*0.3,base-h*0.6),(cx+w*0.65,base-h*0.7),(cx+w,base)],fill=col)
for cx,sc in ((400,0.75),(624,0.75),(512,1.0)):
    flame(cx,860,110*sc,230*sc,(255,110,40,255))
    flame(cx,860,72*sc,160*sc,(255,180,60,255))
    flame(cx,860,36*sc,90*sc,(255,240,170,255))
d.rounded_rectangle([300,850,724,880],radius=12,fill=(70,48,40,255))
# pot body
d.ellipse([260,430,764,530],fill=(40,36,44,255))
d.chord([270,360,754,730],0,180,fill=(58,52,64,255))
d.rectangle([270,470,754,550],fill=(58,52,64,255))
d.ellipse([250,430,774,510],fill=(84,78,92,255))
d.ellipse([280,442,744,500],fill=(150,200,90,255))   # stew
d.ellipse([340,455,430,485],fill=(200,235,140,255))
d.ellipse([560,450,650,480],fill=(120,170,70,255))
# handles
d.ellipse([200,470,280,530],outline=(84,78,92,255),width=22)
d.ellipse([744,470,824,530],outline=(84,78,92,255),width=22)
# ladle sticking out
d.line([(590,470),(730,190)],fill=(170,120,70,255),width=34)
d.ellipse([705,160,755,210],fill=(150,100,60,255))
# steam
for x,top in ((390,250),(480,210)):
    for k in range(3):
        y=top+k*70
        d.arc([x-30,y,x+30,y+70],90 if k%2 else 270,270 if k%2 else 90,fill=(235,225,255,150),width=16)
# rim highlight
d.arc([250,430,774,510],190,350,fill=(140,132,150,255),width=8)
out=sys.argv[1]
img.save(out+"/icon.png")
img.resize((512,512),Image.LANCZOS).save(out+"/icon-512.png")
img.save(out+"/icon.ico",sizes=[(256,256),(128,128),(64,64),(48,48),(32,32),(16,16)])
