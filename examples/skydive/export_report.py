"""Optional offline report builder. Requires Python, markdown-it-py and beautifulsoup4."""
from pathlib import Path
from bs4 import BeautifulSoup
from markdown_it import MarkdownIt

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
MARKDOWN = ROOT / 'docs/skydive.zh.md'
OUT = ROOT / '.dsh-swarm/artifacts/lingshu-skydive-analysis.html'
CSS = """.reader{display:grid;grid-template-columns:225px minmax(0,1fr);gap:28px;align-items:start;margin-bottom:44px}
.toc{position:sticky;top:26px;display:grid;gap:3px;align-content:start}
.toc p{color:var(--muted);font-size:12px;margin:0 0 12px 13px;letter-spacing:.12em}
.toc a{padding:10px 12px;line-height:1.45;color:#3e5450;text-decoration:none;border-radius:9px;font-size:14px}
.toc a:hover,.toc a[aria-current]{color:#0a6359;background:#e1eee6;font-weight:600}
.toc .btn{margin:17px 0 0}
.analysis{min-width:0;border:1px solid var(--line);background:white;border-radius:17px;padding:31px clamp(22px,3.2vw,54px);color:#263d3a;line-height:1.9;overflow-wrap:anywhere}
.analysis h2{scroll-margin-top:16px;margin:39px 0 15px;padding-top:24px;border-top:1px solid var(--line);font-size:24px;line-height:1.5;letter-spacing:-.028em;color:#132d27}
.analysis h3{margin:24px 0 8px;font-size:18px;color:#125646}
.analysis p,.analysis ul,.analysis ol{margin:12px 0}
.analysis p:first-child{font-size:13px;color:var(--muted);margin-top:0}
.analysis p:nth-child(2){padding:17px 19px;background:#eff6ef;border-left:3px solid #378768;border-radius:0 10px 10px 0}
.analysis li{margin-bottom:8px}
.analysis ol,.analysis ul{padding-left:23px}
.analysis li::marker{color:#116d58;font-weight:600}
.analysis a{color:#096858;font-size:.93em;text-decoration-color:#9cc8b9;text-underline-offset:3px}
.analysis table{border-collapse:separate;border-spacing:0;width:100%;font-size:14px;line-height:1.74;border-radius:12px;border:1px solid var(--line);overflow:hidden;text-align:left;margin:17px 0}
.analysis th,.analysis td{vertical-align:top;padding:11px 14px;border-bottom:1px solid #e4ebe6}
.analysis tbody tr:last-child td{border-bottom:0}
.analysis th{background:#eff4ef;color:#35594e}
.analysis td:first-child{min-width:7em;width:20%;font-weight:600}
.analysis code{background:#f0f3f4;padding:2px 5px;font-family:var(--mono);font-size:.89em;color:#205a52;border-radius:5px;overflow-wrap:anywhere}
.analysis pre{margin:14px 0;background:#163834;color:#eefaf4;padding:17px 22px;overflow:auto;border-radius:12px;line-height:1.65;max-width:100%}
.analysis pre code{color:inherit;background:transparent;padding:0;font-size:13px}
@media(max-width:970px){.reader{grid-template-columns:1fr;gap:14px}.toc{position:static;grid-template-columns:1fr 1fr}.toc p{display:none}.toc a{font-size:13px;padding:8px}.toc .btn{font-size:13px;margin:0}.analysis{padding:20px}.analysis h2{font-size:21px}}
@media(max-width:600px){.analysis table,.analysis tbody{display:block}.analysis thead{display:none}.analysis tr{display:block;padding:12px 13px;border-bottom:1px solid var(--line)}.analysis tr:last-child{border:0}.analysis td,.analysis td:first-child{display:block;border:none;width:100%;padding:3px 0}.analysis td:before{content:attr(data-label);display:block;font-weight:600;font-size:12px;color:var(--green)}.analysis{padding:16px;font-size:14px}.analysis h2{font-size:19px}.analysis h3{font-size:16px}.analysis pre code{font-size:12px}.analysis pre{padding:13px}.analysis ol,.analysis ul{padding-left:19px}.toc a{font-size:12px}.nav nav{gap:0;margin:0}.nav nav button{padding-inline:2px;font-size:13px}}
@media print{header,.toc,#escapeNotice,.heading button,#lab,#how,#plan{display:none!important}#report{display:block!important}.reader,.analysis{display:block;padding:0;border:0}.shell{width:100%}.analysis h2,.analysis h3{break-after:avoid}.analysis tr,.analysis pre{break-inside:avoid}.analysis pre,.analysis pre code{color:black;background:white;white-space:pre-wrap}.analysis a{color:#085550}body,:root{background:white}}"""

def build():
    demo = (HERE / 'index.html').read_text(encoding='utf-8')
    source = MARKDOWN.read_text(encoding='utf-8')
    # Local source links are for the repository. The single-file report works when moved elsewhere.
    body = source.split('\n\n', 2)[2]
    rendered = MarkdownIt('commonmark', {'html': False}).enable('table').render(body)
    soup = BeautifulSoup(rendered, 'html.parser')
    for link in soup.find_all('a'):
        if link['href'].startswith('https://'):
            link['target'] = '_blank'
            link['rel'] = 'noreferrer'
        else:
            link.unwrap()
    for table in soup.find_all('table'):
        headings = [th.get_text(strip=True) for th in table.select('thead th')]
        for row in table.select('tbody tr'):
            cells = row.select('td')
            if len(cells) != len(headings):
                raise ValueError('Malformed table')
            for heading, cell in zip(headings, cells):
                cell['data-label'] = heading
    sections = soup.find_all('h2')
    titles = ['用户如何协作', '原理与性能', 'DSH 能力核对', '模块与控制权', '协作与项目记忆', '路线与验收', '复核方法', '后台操作实测']
    if len(titles) != len(sections):
        raise ValueError('Update report navigation to match the chapters')
    nav = []
    for number, (section, label) in enumerate(zip(sections, titles), 1):
        section['id'] = f'chapter-{number}'
        nav.append(f'<a href="#chapter-{number}">{number:02d}　{label}</a>')
    reader = f"""
    <section id="report" hidden>
      <div class="heading"><div><div class="eyebrow">03 <i></i> 研究报告</div>
        <h1>Skydive 解析与灵枢桌面协作方案</h1>
        <p>交互流程、技术原理、宿主约束与上线条件</p>
      </div></div>
      <div class="reader">
        <div class="toc" role="navigation" aria-label="章节"><p>阅读目录</p>{''.join(nav)}
          <button class="btn primary" id="fromReport">回到交互演练</button>
        </div>
        <article class="analysis">{soup}</article>
      </div>
    </section>
    """
    logic = """
    $('fromReport').onclick=()=>switchTab('lab')
    function indicateSection(){
      if(currentTab!=='report')return
      let index=0
      document.querySelectorAll('.analysis h2').forEach((h,i)=>{
        if (h.getBoundingClientRect().top<100) index=i
      })
      document.querySelectorAll('.toc a').forEach((a,i)=>{
        if (i===index) a.setAttribute('aria-current','location')
        else a.removeAttribute('aria-current')
      })
    }
    window.addEventListener('scroll',indicateSection,{passive:true})
    document.querySelector('[data-view="report"]').addEventListener('click', indicateSection)
    if(location.hash==='#report'||/^#chapter-[1-8]$/.test(location.hash)) {
      switchTab('report')
      if (location.hash!=='#report') document.querySelector(location.hash).scrollIntoView()
      indicateSection()
    }
    """
    demo = demo.replace('</style>', CSS + '\n</style>', 1)
    demo = demo.replace('</nav>', '<button data-view="report" aria-pressed="false">完整解析</button></nav>', 1)
    demo = demo.replace('<div id="escapeNotice"', reader + '<div id="escapeNotice"', 1)
    demo = demo.replace("['lab','how','plan']", "['lab','how','plan','report']")
    demo = demo.replace('render()\n</script>', 'render()\n' + logic + '\n</script>')
    demo = demo.replace('<title>灵枢 · 桌面协作交互演练</title>', '<title>Skydive 解析与灵枢桌面协作演练</title>')
    if not all(marker in demo for marker in ['indicateSection()', "'plan','report'", 'id="report"', 'id="chapter-7"']):
        raise ValueError('Preview template changed')
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(demo, encoding='utf-8', newline='\n')
    print(OUT)

if __name__ == '__main__':
    build()
