from bs4 import BeautifulSoup
from db import selectHeadlines
from datetime import datetime
import html  # Add this import
from siteConfig import SITE_URL

def updataeHeadlines(runtime, sourceName, generatedTime, ratingsEnabled=False):
    headlines = selectHeadlines(runtime)
    headlines_html = '<ul>'
    for headline in headlines:
        # Escape both the URL and the headline text
        safe_url = html.escape(headline[3], quote=True)
        safe_headline = html.escape(headline[2])
        headlines_html += f'<li><a href="{safe_url}">{safe_headline}</a></li>'
    headlines_html += '</ul>'
    update_div_content('website/index.html', 'headlineList', headlines_html)
    update_div_content('website/index.html', 'headlineSource', sourceName)
    update_div_content('website/index.html', 'generatedTimestamp', generatedTime)
    update_share_tags('website/index.html', runtime, sourceName, generatedTime, len(headlines))
    set_rating_painting('website/index.html', runtime if ratingsEnabled else None)
    set_asset_versions('website/index.html', runtime)
    return

def set_asset_versions(html_file, runtime):
    """Give today's painting and video a URL that changes with each run.

    paint.png and generated.mp4 keep the same name every run, so a browser that
    cached the last one could keep showing it. With ?v=<runtime> on the end, each
    new painting is a new URL and is always fetched fresh (see website/_headers).
    """
    with open(html_file, 'r', encoding='utf-8') as file:
        soup = BeautifulSoup(file.read(), 'html.parser')
    for tag, attr in (('video', 'poster'), ('source', 'src'), ('img', 'src')):
        for el in soup.find_all(tag):
            path = el.get(attr, '').split('?')[0]
            if path in ('paint.png', 'generated.mp4'):
                el[attr] = f'{path}?v={runtime}'
    with open(html_file, 'w', encoding='utf-8') as file:
        file.write(str(soup))

def set_rating_painting(html_file, painting):
    """Tell the star widget (website/rating.js) which painting it rates.

    With painting None the attribute is removed and the page shows no stars.
    """
    with open(html_file, 'r', encoding='utf-8') as file:
        soup = BeautifulSoup(file.read(), 'html.parser')
    tag = soup.find(id='rating')
    if tag is None:
        print("Element with ID 'rating' not found in the HTML file.")
        return False
    if painting:
        tag['data-painting'] = painting
    elif tag.has_attr('data-painting'):
        del tag['data-painting']
    with open(html_file, 'w', encoding='utf-8') as file:
        file.write(str(soup))
    return True

def update_share_tags(html_file, runtime, sourceName, generatedTime, headlineCount):
    """Point the link-preview tags at the current painting.

    The image URL carries the runtime so that sites which cache previews by URL
    (Facebook, Slack, iMessage...) fetch the new painting instead of an old copy.
    """
    description = f'A painting of the news, made from {headlineCount} headlines from {sourceName} on {generatedTime}.'
    image = f'{SITE_URL}/paint.png?v={runtime}'
    update_meta_tags(html_file, {
        'description': description,
        'og:description': description,
        'twitter:description': description,
        'og:image': image,
        'twitter:image': image,
    })

def update_meta_tags(html_file, values):
    """Set <meta> tag contents in the page head, adding tags that are missing.

    Keys starting with 'og:' are matched on the property attribute, others on name.
    """
    with open(html_file, 'r', encoding='utf-8') as file:
        soup = BeautifulSoup(file.read(), 'html.parser')
    for key, content in values.items():
        attr = 'property' if key.startswith('og:') else 'name'
        tag = soup.find('meta', attrs={attr: key})
        if tag is None:
            tag = soup.new_tag('meta', attrs={attr: key})
            soup.head.append(tag)
        tag['content'] = content
    with open(html_file, 'w', encoding='utf-8') as file:
        file.write(str(soup))

def update_div_content(html_file, div_id, new_content, output_file=None):
    """
    Load an HTML file and change the contents of a div with the specified ID.
    
    Parameters:
    html_file (str): Path to the HTML file
    div_id (str): ID of the div to modify
    new_content (str): New content to put in the div
    output_file (str): Path to save the modified HTML (if None, overwrites original)
    """
    # Load the HTML file
    with open(html_file, 'r', encoding='utf-8') as file:
        html_content = file.read()
    
    # Parse the HTML
    soup = BeautifulSoup(html_content, 'html.parser')
    
    # Find the element by ID
    target_div = soup.find(id=div_id)
    
    if target_div:
        # Clear existing content and add new content
        target_div.clear()
        target_div.append(BeautifulSoup(new_content, 'html.parser'))
        
        # Save the modified HTML
        output_path = output_file if output_file else html_file
        with open(output_path, 'w', encoding='utf-8') as file:
            file.write(str(soup))
        return True
    else:
        print(f"Div with ID '{div_id}' not found in the HTML file.")
        return False