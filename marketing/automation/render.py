"""Create high-quality FC ARENA 4:5 feed posters from licensed in-project cinematic art.
No paid image API; supplied artwork is edited with new typography and layout per day.
"""
import argparse
import hashlib
import math
from datetime import date
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont, ImageOps, ImageEnhance

ROOT = Path(__file__).resolve().parent
GRID = ROOT / "assets/cinematic-grid.jpg"
LOGO_CANDIDATES = (
    ROOT.parent.parent / "apps/web/public/icons/brand-full.png",
    ROOT.parent.parent / "apps/web/public/icons/icon-512-v3.png",
)
LOGO = next((candidate for candidate in LOGO_CANDIDATES if candidate.is_file()), LOGO_CANDIDATES[-1])
W,H = 1080,1350
NAVY=(4,12,29); GOLD=(244,188,75); WHITE=(247,248,252)

CAMPAIGNS=[
 ("YOUR FOOTBALL WORLD","BUILT TO COMPETE","Leagues, tournaments, rankings and rivalries worldwide.","GET FC ARENA"),
 ("JOIN THE ARENA","FIND YOUR RIVALS","Compete with EA FC Mobile communities across the globe.","PLAY ON FC ARENA"),
 ("STOP USING SPREADSHEETS","OCR RESULT VERIFICATION","Upload match screenshots to confirm scores faster.","TRY FC ARENA"),
 ("MATCHDAY IS HERE","KNOW YOUR OPPONENT","Live fixtures, standings and brackets in one arena.","CHECK YOUR FIXTURES"),
 ("EVERY POINT MATTERS","CLIMB THE RANKINGS","Build your permanent player career and win rate.","EXPLORE RANKINGS"),
 ("CHASE THE GOLD","THE GOLDEN BOOT","Every verified goal counts toward seasonal awards.","MAKE YOUR MARK"),
 ("BUILD YOUR SQUAD","ARENA FANTASY","Pick captains, manage transfers and top the table.","PLAY FANTASY"),
 ("BUILD YOUR LEGACY","BALLON D'OR SEASON","Great performances shape the global season race.","EXPLORE AWARDS"),
 ("HEAD TO HEAD","PROVE YOUR RIVALRY","Compare verified wins, draws and goals vs any rival.","COMPARE H2H"),
 ("ONE GLOBAL ARENA","LEAGUE WARS","Challenge rival leagues and defend your club crest.","FIND YOUR LEAGUE"),
 ("SHARE EVERY WIN","MATCHDAY STORY CARDS","Export verified results and player cards in one tap.","SHARE YOUR CARD"),
 ("INVITE & EARN","BRING YOUR SQUAD","Invite friends and earn Arena Coins together.","INVITE FRIENDS"),
 ("READY FOR KICKOFF","OPEN TOURNAMENTS","Browse live competitions on web or Google Play.","JOIN A TOURNAMENT"),
 ("PLAY. COMPETE. BELONG.","THIS IS FC ARENA","The global EA FC Mobile tournament platform.","VISIT FCARENA.IN")
]

def font(sz,bold=True):
    paths=(["/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
            "/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf",
            "C:/Windows/Fonts/arialbd.ttf",
            "C:/Windows/Fonts/segoeuib.ttf"]
           if bold else
           ["/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/liberation2/LiberationSans-Regular.ttf",
            "C:/Windows/Fonts/arial.ttf",
            "C:/Windows/Fonts/segoeui.ttf"])
    for p in paths:
        if Path(p).exists(): return ImageFont.truetype(p,sz)
    try:
        return ImageFont.load_default(size=sz)
    except TypeError:
        return ImageFont.load_default()

def center(draw,word,y,f,fill,stroke=0):
    b=draw.textbbox((0,0),word,font=f,stroke_width=stroke)
    x=(W-(b[2]-b[0]))//2
    draw.text((x,y),word,font=f,fill=fill,stroke_width=stroke,
              stroke_fill=(22,15,13) if stroke else None)

def center_in_box(draw,word,y0,y1,f,fill):
    b=draw.textbbox((0,0),word,font=f)
    x=(W-(b[2]-b[0]))//2
    y=y0+((y1-y0)-(b[3]-b[1]))//2-b[1]
    draw.text((x,y),word,font=f,fill=fill)

def background(day):
    with Image.open(GRID) as raw:
        src=raw.convert("RGB")
        pw,ph=src.size
        k=day.toordinal()%4
        col=k%2;row=k//2
        # Avoid the narrow white cross-lines separating our four original scenes.
        x0=round(col*pw/2)+(8 if col else 0)
        x1=round((col+1)*pw/2)-(9 if not col else 0)
        y0=round(row*ph/2)+(8 if row else 0)
        y1=round((row+1)*ph/2)-(9 if not row else 0)
        cropped=src.crop((x0,y0,x1,y1))
        image=ImageOps.fit(cropped,(W,H),method=Image.Resampling.LANCZOS,centering=(0.42+0.08*(day.toordinal()%3),0.40+0.10*(day.toordinal()%3)))
        if day.toordinal() % 3 == 0:
            image=ImageOps.mirror(image)
        image=ImageEnhance.Color(image).enhance(1.04+(day.toordinal()%7)*0.027)
        image=ImageEnhance.Contrast(image).enhance(1.06)
        return image.convert("RGBA")

def generate(day,output):
    index=day.toordinal()%len(CAMPAIGNS)
    kicker,head,sub,cta=CAMPAIGNS[index]
    art=background(day)
    shade=Image.new("RGBA",(W,H),(0,0,0,0))
    overlay=ImageDraw.Draw(shade,"RGBA")
    # Atmosphere: smooth readable top/bottom vignette with no harsh horizontal seam.
    for y in range(H):
        if y<580:
            t=y/580
            alpha=int(232*(0.5+0.5*math.cos(t*math.pi)))
        elif y<860:
            alpha=12
        else:
            t=(y-860)/(H-860)
            alpha=int(12+218*(0.5-0.5*math.cos(t*math.pi)))
        alpha=max(0,min(240,alpha))
        overlay.line((0,y,W,y),fill=(*NAVY,alpha))
    art=Image.alpha_composite(art,shade)
    d=ImageDraw.Draw(art,"RGBA")
    # Logo uses official in-repo image with a rounded alpha mask so square icons blend seamlessly.
    with Image.open(LOGO) as logo_file:
        logo=logo_file.convert("RGBA")
        logo.thumbnail((220,220),Image.Resampling.LANCZOS)
        mask=Image.new("L",logo.size,0)
        md=ImageDraw.Draw(mask)
        md.rounded_rectangle((4,4,logo.width-5,logo.height-5),radius=42,fill=255)
        logo.putalpha(mask)
        art.alpha_composite(logo,((W-logo.width)//2,46))
    d=ImageDraw.Draw(art,"RGBA")
    d.line((170,286,910,286),fill=(*GOLD,170),width=3)
    center(d,kicker,316,font(30),GOLD)
    f=font(68)
    while d.textbbox((0,0),head,font=f)[2]>950 and f.size>42:
        f=font(f.size-2)
    center(d,head,376,f,WHITE,1)
    # Minimal copy keeps the dramatic stadium/player/trophy visible.
    d.rounded_rectangle((95,1010,985,1102),radius=22,
                        fill=(3,12,28,218),outline=(*GOLD,130),width=2)
    sf=font(30,False)
    while d.textbbox((0,0),sub,font=sf)[2]>840 and sf.size>19:
        sf=font(sf.size-1,False)
    center_in_box(d,sub,1010,1102,sf,WHITE)
    d.rounded_rectangle((150,1138,930,1244),radius=26,
                        fill=(*GOLD,255),outline=(255,225,150,255),width=3)
    cf=font(40)
    while d.textbbox((0,0),cta,font=cf)[2]>715 and cf.size>27:
        cf=font(cf.size-1)
    center_in_box(d,cta,1138,1244,cf,NAVY)
    center(d,"FC ARENA  |  EA FC MOBILE  |  fcarena.in",1280,font(25,False),WHITE)
    out=Path(output);out.parent.mkdir(parents=True,exist_ok=True)
    art.convert("RGB").save(out,format="JPEG",quality=89,optimize=True,progressive=False)
    print(f"FC ARENA premium poster ready: {out} | {day.isoformat()} | design {index+1}")
    return out

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--date",default=date.today().isoformat())
    p.add_argument("--output",default="output/fc-arena-premium.jpg")
    args=p.parse_args()
    generate(date.fromisoformat(args.date),args.output)
