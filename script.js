const GITHUB_RAW = "https://raw.githubusercontent.com";
const GITHUB_API = "https://api.github.com/repos";

var currentActiveId = "";
var currentOrg = "";
var currentRepo = "";
var currentDocsPath = "";
var repoMetaCache = {};

async function getRepoMeta(org, repo) {
    var key = org + "/" + repo;
    if (repoMetaCache[key]) return repoMetaCache[key];
    var res = await fetch(GITHUB_API + "/" + org + "/" + repo);
    if (!res.ok) throw new Error("Repository not found: " + org + "/" + repo);
    var data = await res.json();
    repoMetaCache[key] = data;
    return data;
}

/* ── Routing ── */

function safeDecode(s) {
    try {
        return decodeURIComponent(s);
    } catch (e) {
        return s;
    }
}

function encodePath(path) {
    return path.split("/").map(encodeURIComponent).join("/");
}

function buildDocUrl(org, repo, file, hash) {
    var url = "/" + encodeURIComponent(org) + "/" + encodeURIComponent(repo);
    if (file) url += "/" + encodePath(file);
    return url + (hash || "");
}

function isMarkdownPath(path) {
    return /\.(md|markdown|mdx)$/i.test(path);
}

function scrollToHash() {
    if (!location.hash) {
        window.scrollTo(0, 0);
        return;
    }
    var el = document.getElementById(safeDecode(location.hash.slice(1)));
    if (el) el.scrollIntoView({ block: "start" });
}

function parseHash() {
    var h = location.pathname.replace(/^\//, "");
    if (!h) return null;
    var p = h.split("/").filter(Boolean);
    if (p.length < 2) return null;
    var result = { org: p[0], repo: p[1] };
    if (p.length > 2) {
        result.docsPath = p.slice(2).join("/");
    }
    return result;
}

function goToRepo() {
    const v = document.getElementById("repo-input").value.trim();
    const cleaned = v.replace(/https?:\/\/(www\.)?github\.com\/?/, "").replace(
        /^\/+|\/+$/g,
        "",
    ).replace(/\.git$/, "");
    if (cleaned.includes("/")) {
        history.pushState(null, "", "/" + cleaned);
        onRouteChange();
    }
}

document.getElementById("repo-input").addEventListener("keydown", function (e) {
    if (e.key === "Enter") goToRepo();
});

/* ── View toggling ── */

function showView(name) {
    ["home", "loading", "error", "docs"].forEach(function (id) {
        const el = document.getElementById(id);
        el.style.display = "none";
        el.classList.remove("active");
    });
    const target = document.getElementById(name);
    target.style.display = "flex";
}

/* ── Markdown parser ── */

function parseMarkdown(md) {
    var html = md;

    // Stash code blocks
    var codeBlocks = [];
    html = html.replace(/```(\w*)\n([\s\S]*?)```/g, function (_, lang, code) {
        var escaped = code.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(
            />/g,
            "&gt;",
        );
        var ph = "%%CB_" + codeBlocks.length + "%%";
        codeBlocks.push(
            '<pre><code class="language-' + (lang || "text") + '">' +
                escaped.trimEnd() + "</code></pre>",
        );
        return ph;
    });

    html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
    html = html.replace(
        /!\[([^\]]*)\]\(([^)]+)\)/g,
        '<img src="$2" alt="$1" loading="lazy" />',
    );
    html = html.replace(
        /\[([^\]]+)\]\(([^)]+)\)/g,
        '<a href="$2" target="_blank" rel="noopener">$1</a>',
    );

    html = html.replace(/^######\s+(.+)$/gm, "<h6>$1</h6>");
    html = html.replace(/^#####\s+(.+)$/gm, "<h5>$1</h5>");
    html = html.replace(/^####\s+(.+)$/gm, "<h4>$1</h4>");
    html = html.replace(/^###\s+(.+)$/gm, "<h3>$1</h3>");
    html = html.replace(/^##\s+(.+)$/gm, "<h2>$1</h2>");
    html = html.replace(/^#\s+(.+)$/gm, "<h1>$1</h1>");

    html = html.replace(/\*\*\*(.+?)\*\*\*/g, "<strong><em>$1</em></strong>");
    html = html.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    html = html.replace(/\*(.+?)\*/g, "<em>$1</em>");
    html = html.replace(/~~(.+?)~~/g, "<del>$1</del>");

    html = html.replace(/^(-{3,}|\*{3,}|_{3,})$/gm, "<hr />");
    html = html.replace(/^>\s+(.+)$/gm, "<blockquote>$1</blockquote>");
    html = html.replace(/<\/blockquote>\n<blockquote>/g, "\n");

    // Tables
    html = html.replace(
        /^(\|.+\|)\n(\|[-| :]+\|)\n((?:\|.+\|\n?)*)/gm,
        function (_, hdr, _sep, body) {
            var ths = hdr.split("|").filter(function (c) {
                return c.trim();
            }).map(function (c) {
                return "<th>" + c.trim() + "</th>";
            }).join("");
            var rows = body.trim().split("\n").filter(function (r) {
                return r.trim();
            }).map(function (row) {
                var tds = row.split("|").filter(function (c) {
                    return c.trim();
                }).map(function (c) {
                    return "<td>" + c.trim() + "</td>";
                }).join("");
                return "<tr>" + tds + "</tr>";
            }).join("");
            return "<table><thead><tr>" + ths + "</tr></thead><tbody>" + rows +
                "</tbody></table>";
        },
    );

    // Lists
    html = html.replace(/^[\t ]*[-*+]\s+(.+)$/gm, "<li>$1</li>");
    html = html.replace(/((?:<li>.*<\/li>\n?)+)/g, "<ul>$1</ul>");
    html = html.replace(/^[\t ]*\d+\.\s+(.+)$/gm, "<oli>$1</oli>");
    html = html.replace(/((?:<oli>.*<\/oli>\n?)+)/g, function (m) {
        return "<ol>" + m.replace(/<\/?oli>/g, function (t) {
            return t.replace("oli", "li");
        }) + "</ol>";
    });

    // Paragraphs
    var lines = html.split("\n");
    var out = [];
    for (var i = 0; i < lines.length; i++) {
        var t = lines[i].trim();
        if (!t) {
            out.push("");
            continue;
        }
        if (
            /^<(h[1-6]|p|ul|ol|li|table|thead|tbody|tr|th|td|pre|blockquote|hr|div|\/)/i
                .test(t) || /^%%CB_/.test(t)
        ) {
            out.push(t);
            continue;
        }
        out.push("<p>" + t + "</p>");
    }
    html = out.join("\n").replace(/<p>\s*<\/p>/g, "");

    // Restore code blocks
    for (var j = 0; j < codeBlocks.length; j++) {
        html = html.replace("%%CB_" + j + "%%", codeBlocks[j]);
        html = html.replace("<p>%%CB_" + j + "%%</p>", codeBlocks[j]);
    }

    return html;
}

/* ── Heading extraction ── */

function extractHeadings(md) {
    var cleaned = md.replace(/```[\s\S]*?```/g, "");
    var headings = [];
    var re = /^(#{1,6})\s+(.+)$/gm;
    var m;
    while ((m = re.exec(cleaned)) !== null) {
        var level = m[1].length;
        var text = m[2].replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(
            /[*_`~]/g,
            "",
        ).trim();
        var id = text.toLowerCase().replace(/[^\w\s-]/g, "").replace(
            /\s+/g,
            "-",
        ).replace(/-+/g, "-");
        headings.push({ level: level, text: text, id: id });
    }
    return headings;
}

function buildNavTree(headings) {
    if (!headings.length) return [];
    var root = [];
    var stack = [{ children: root, level: 0 }];
    for (var i = 0; i < headings.length; i++) {
        var h = headings[i];
        var node = { level: h.level, text: h.text, id: h.id, children: [] };
        while (stack.length > 1 && stack[stack.length - 1].level >= h.level) {
            stack.pop();
        }
        stack[stack.length - 1].children.push(node);
        stack.push(node);
    }
    return root;
}

/* ── Add IDs to headings in HTML ── */

function addHeadingIds(html, headings) {
    var r = html;
    var used = {};
    for (var i = 0; i < headings.length; i++) {
        var h = headings[i];
        var tag = "h" + h.level;
        var safe = h.text.replace(/[^\w\s]/g, "");
        var re = new RegExp("<" + tag + ">([\\s\\S]*?)</" + tag + ">", "g");
        var m;
        while ((m = re.exec(r)) !== null) {
            if (used[m.index]) continue;
            var inner = m[1].replace(/<[^>]+>/g, "").replace(/[^\w\s]/g, "")
                .trim();
            if (inner.indexOf(safe) !== -1 || safe.indexOf(inner) !== -1) {
                var replacement = "<" + tag + ' id="' + h.id + '">' + m[1] +
                    "</" + tag + ">";
                r = r.slice(0, m.index) + replacement +
                    r.slice(m.index + m[0].length);
                used[m.index] = true;
                break;
            }
        }
    }
    return r;
}

/* ── Resolve relative URLs and rewrite same-repo doc links ── */

function rewriteUrls(html, org, repo, branch, currentPath) {
    var rawRepoPrefix = "/" + encodeURIComponent(org) + "/" + encodeURIComponent(
        repo,
    ) + "/" + encodePath(branch) + "/";
    var rawRepoBase = GITHUB_RAW + rawRepoPrefix;
    var rawOrigin = new URL(rawRepoBase).origin;
    var currentBase = rawRepoBase + encodePath(currentPath || "README.md");

    function toRepoRelative(absoluteUrl) {
        var u;
        try {
            u = new URL(absoluteUrl);
        } catch (e) {
            return null;
        }
        if (u.origin !== rawOrigin) return null;
        if (u.pathname.indexOf(rawRepoPrefix) !== 0) return null;
        var relEncoded = u.pathname.slice(rawRepoPrefix.length);
        if (!relEncoded) return null;
        var file = relEncoded.split("/").map(safeDecode).join("/");
        return { file: file, hash: u.hash };
    }

    function resolveRelative(value) {
        try {
            if (value.charAt(0) === "/") {
                return new URL(value.replace(/^\/+/, ""), rawRepoBase);
            }
            return new URL(value, currentBase);
        } catch (e) {
            return null;
        }
    }

    function githubBlobUrl(value) {
        var u;
        try {
            u = new URL(value);
        } catch (e) {
            return null;
        }
        var host = u.hostname.replace(/^www\./i, "").toLowerCase();
        if (host === "github.com") {
            var segs = u.pathname.split("/").filter(Boolean).map(safeDecode);
            if (segs.length < 5) return null;
            if (segs[0] !== org || segs[1] !== repo) return null;
            if (segs[2] !== "blob") return null;
            var branchParts = branch.split("/");
            for (var i = 0; i < branchParts.length; i++) {
                if (segs[3 + i] !== branchParts[i]) return null;
            }
            var file = segs.slice(3 + branchParts.length).join("/");
            if (!file || !isMarkdownPath(file)) return null;
            return { file: file, hash: u.hash };
        }
        if (host === "raw.githubusercontent.com") {
            var rel = toRepoRelative(u.href);
            if (!rel || !isMarkdownPath(rel.file)) return null;
            return rel;
        }
        return null;
    }

    function internalAnchor(target) {
        return '<a href="' + buildDocUrl(org, repo, target.file, target.hash) +
            '" data-internal>';
    }

    // Resolve <img src="..."> relative to the current file's directory
    html = html.replace(
        /(<img\b[^>]*?\bsrc=")([^"]*)(")/g,
        function(match, pre, src, post) {
            if (!src || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src)) return match;
            var resolved = resolveRelative(src);
            return resolved ? pre + resolved.href + post : match;
        },
    );

    // Rewrite links generated by parseMarkdown
    html = html.replace(
        /<a href="([^"]*)" target="_blank" rel="noopener">/g,
        function(match, href) {
            if (!href) return match;

            // Same-page anchor link
            if (href.charAt(0) === "#") {
                return '<a href="' + href + '">';
            }

            // Absolute URL — check for same-repo GitHub markdown links
            if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) {
                var ghTarget = githubBlobUrl(href);
                return ghTarget ? internalAnchor(ghTarget) : match;
            }

            // Relative / root-relative link
            var resolved = resolveRelative(href);
            if (!resolved) return match;

            var rel = toRepoRelative(resolved.href);
            if (rel && isMarkdownPath(rel.file)) {
                return internalAnchor(rel);
            }

            return '<a href="' + resolved.href +
                '" target="_blank" rel="noopener">';
        },
    );

    return html;
}

/* ── Build sidebar nav DOM ── */

function renderNavTree(nodes, parentUl) {
    for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i];
        var li = document.createElement("li");
        var row = document.createElement("div");
        row.className = "nav-row";

        if (node.children.length > 0) {
            var btn = document.createElement("button");
            btn.className = "toggle-btn";
            btn.textContent = "▼";
            btn.setAttribute("aria-label", "Collapse");
            (function (btn, li) {
                btn.addEventListener("click", function () {
                    var sub = li.querySelector("ul");
                    if (!sub) return;
                    var hidden = sub.style.display === "none";
                    sub.style.display = hidden ? "" : "none";
                    btn.textContent = hidden ? "▼" : "▶";
                    btn.setAttribute(
                        "aria-label",
                        hidden ? "Collapse" : "Expand",
                    );
                });
            })(btn, li);
            row.appendChild(btn);
        } else {
            var spacer = document.createElement("span");
            spacer.className = "spacer";
            row.appendChild(spacer);
        }

        var a = document.createElement("a");
        a.href = "#" + node.id;
        a.className = "nav-link" + (node.level > 2 ? " child" : "");
        a.textContent = node.text;
        a.setAttribute("data-id", node.id);
        a.addEventListener("click", function (e) {
            e.preventDefault();
            var id = this.getAttribute("data-id");
            var target = document.getElementById(id);
            if (target) {
                target.scrollIntoView({ behavior: "smooth", block: "start" });
                setActive(id);
            }
        });
        row.appendChild(a);
        li.appendChild(row);

        if (node.children.length > 0) {
            var sub = document.createElement("ul");
            renderNavTree(node.children, sub);
            li.appendChild(sub);
        }

        parentUl.appendChild(li);
    }
}

function setActive(id) {
    if (id === currentActiveId) return;
    currentActiveId = id;
    var links = document.querySelectorAll("#sidebar a.nav-link");
    for (var i = 0; i < links.length; i++) {
        links[i].classList.toggle(
            "active",
            links[i].getAttribute("data-id") === id,
        );
    }
}

/* ── Intersection Observer for active heading ── */

var observer = null;

function setupObserver() {
    if (observer) observer.disconnect();
    observer = new IntersectionObserver(function (entries) {
        for (var i = 0; i < entries.length; i++) {
            if (entries[i].isIntersecting) {
                setActive(entries[i].target.id);
                break;
            }
        }
    }, { rootMargin: "-5% 0px -90% 0px" });

    var headings = document.querySelectorAll(
        "#article h1[id], #article h2[id], #article h3[id], #article h4[id], #article h5[id], #article h6[id]",
    );
    for (var i = 0; i < headings.length; i++) observer.observe(headings[i]);
}

/* ── Fetch and render ── */

function setupNavLink(ids, href, show) {
    for (var i = 0; i < ids.length; i++) {
        var el = document.getElementById(ids[i]);
        if (!el) continue;
        if (show) {
            el.href = href;
            el.style.display = "";
            el.onclick = function(e) {
                e.preventDefault();
                history.pushState(null, "", this.href);
                onRouteChange();
            };
        } else {
            el.style.display = "none";
        }
    }
}

function setupTopnavLinks(org, repo, branch, repoFiles) {
    var base = "/" + org + "/" + repo;
    setupNavLink(["topnav-docs", "bottomnav-docs"], base + "/docs/", repoFiles.hasDocsFolder);
    setupNavLink(["topnav-license", "bottomnav-license"], base + "/" + (repoFiles.licenseFile || ""), !!repoFiles.licenseFile);
}

async function loadRepo(org, repo) {
    showView("loading");
    document.getElementById("loading-msg").innerHTML =
        'Fetching README for <strong style="font-family:monospace">' + org +
        "/" + repo + "</strong>…";

    try {
        var repoData = await getRepoMeta(org, repo);
        var branch = repoData.default_branch || "main";

        var repoFiles = { hasDocsFolder: false, licenseFile: null };
        var rootCheckPromise = fetch(GITHUB_API + "/" + org + "/" + repo + "/contents/?ref=" + branch)
            .then(function(r) { return r.ok ? r.json() : []; })
            .then(function(items) {
                if (!Array.isArray(items)) return;
                for (var i = 0; i < items.length; i++) {
                    var name = items[i].name.toLowerCase();
                    if (items[i].type === "dir" && name === "docs") repoFiles.hasDocsFolder = true;
                    if (name === "license") repoFiles.licenseFile = items[i].name;
                }
            })
            .catch(function() {});

        var md = null;
        var files = ["README.md", "readme.md", "README", "Readme.md"];
        for (var i = 0; i < files.length; i++) {
            var res = await fetch(
                GITHUB_RAW + "/" + org + "/" + repo + "/" + branch + "/" +
                    files[i],
            );
            if (res.ok) {
                md = await res.text();
                break;
            }
        }
        if (!md) throw new Error("No README found in this repository.");

        document.getElementById("sidebar-gh-link").href =
            "https://github.com/" + org + "/" + repo;

        if (repoData.homepage) {
            document.getElementById("site-url-link").href = repoData.homepage;
            document.getElementById("site-url-link").style.display = "";
        } else {
            document.getElementById("site-url-link").style.display = "none";
        }

        setupNavLink(["topnav-home", "bottomnav-home"], "/" + org + "/" + repo, true);

        // Parse
        var headings = extractHeadings(md);
        var tree = buildNavTree(headings);
        var html = parseMarkdown(md);
        html = addHeadingIds(html, headings);
        html = rewriteUrls(html, org, repo, branch, "README.md");

        // Render
        document.title = org + "/" + repo + " — readme.docs";

        currentOrg = org;
        currentRepo = repo;
        currentDocsPath = "";

        await rootCheckPromise;
        setupTopnavLinks(org, repo, branch, repoFiles);

        var navUl = document.getElementById("nav-tree");
        navUl.innerHTML = "";
        renderNavTree(tree, navUl);

        document.getElementById("article").innerHTML = html;

        showView("docs");

        window.github_url = "www.github.com/" + org + "/" + repo;

        // Start observer after DOM settles
        setTimeout(function() {
            setupObserver();
            scrollToHash();
        }, 100);

        setupStickyTitle();
    } catch (err) {
        document.getElementById("error-msg").textContent = err.message;
        showView("error");
    }
}

/* ── Docs browsing ── */

function buildBreadcrumb(org, repo, docsPath) {
    var parts = docsPath.split("/").filter(Boolean);
    var html = '<nav class="breadcrumb" aria-label="Breadcrumb">';
    html += '<a href="/' + org + '/' + repo + '" data-internal>' + repo + '</a>';

    var accumulated = "";
    for (var i = 0; i < parts.length; i++) {
        html += ' <span class="breadcrumb-sep">/</span> ';
        accumulated += (accumulated ? "/" : "") + parts[i];
        if (i < parts.length - 1) {
            html += '<a href="/' + org + '/' + repo + '/' + accumulated + '" data-internal>' + parts[i] + '</a>';
        } else {
            html += '<span class="breadcrumb-current">' + parts[i] + '</span>';
        }
    }

    html += '</nav>';
    return html;
}

function formatPathTitle(docsPath) {
    var parts = docsPath.split("/").filter(Boolean);
    var name = parts[parts.length - 1] || "docs";
    return name.replace(/\.(md|markdown|mdx)$/i, "");
}

function renderDirectoryListing(items, org, repo, docsPath) {
    var navUl = document.getElementById("nav-tree");
    navUl.innerHTML = "";
    if (observer) observer.disconnect();
    window.scrollTo(0, 0);

    var breadcrumb = buildBreadcrumb(org, repo, docsPath);

    var dirs = [];
    var files = [];
    for (var i = 0; i < items.length; i++) {
        if (items[i].type === "dir") {
            dirs.push(items[i]);
        } else {
            files.push(items[i]);
        }
    }
    dirs.sort(function(a, b) { return a.name.localeCompare(b.name); });
    files.sort(function(a, b) { return a.name.localeCompare(b.name); });
    var sorted = dirs.concat(files);

    var html = breadcrumb;
    html += '<h1>' + formatPathTitle(docsPath) + '</h1>';

    if (sorted.length === 0) {
        html += '<p style="color:#666;margin-top:1em;">This directory is empty.</p>';
    } else {
        html += '<ul class="dir-listing">';
        for (var i = 0; i < sorted.length; i++) {
            var item = sorted[i];
            var icon = item.type === "dir" ? "&#128193; " : "&#128196; ";
            var itemPath = "/" + org + "/" + repo + "/" + item.path;
            html += '<li>';
            html += '<a href="' + itemPath + '" class="dir-listing-link" data-internal>';
            html += icon + item.name;
            if (item.type === "dir") html += "/";
            html += '</a>';
            html += '</li>';
        }
        html += '</ul>';
    }

    document.getElementById("article").innerHTML = html;
}

async function renderDocFile(fileData, org, repo, branch, docsPath) {
    var rawUrl = GITHUB_RAW + "/" + org + "/" + repo + "/" + branch + "/" + docsPath;
    var res = await fetch(rawUrl);
    if (!res.ok) throw new Error("Could not fetch file: " + docsPath);
    var content = await res.text();
    window.scrollTo(0, 0);

    var isMarkdown = /\.(md|markdown|mdx)$/i.test(docsPath);
    var breadcrumb = buildBreadcrumb(org, repo, docsPath);

    if (isMarkdown) {
        var headings = extractHeadings(content);
        var tree = buildNavTree(headings);
        var html = parseMarkdown(content);
        html = addHeadingIds(html, headings);
        html = rewriteUrls(html, org, repo, branch, docsPath);

        var navUl = document.getElementById("nav-tree");
        navUl.innerHTML = "";
        renderNavTree(tree, navUl);

        document.getElementById("article").innerHTML = breadcrumb + html;

        setTimeout(setupObserver, 100);
        setupStickyTitle();
    } else {
        var navUl = document.getElementById("nav-tree");
        navUl.innerHTML = "";
        if (observer) observer.disconnect();

        var escaped = content.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        var html = breadcrumb;
        html += '<h1>' + formatPathTitle(docsPath) + '</h1>';
        html += '<p style="margin-bottom:1em;"><a href="https://github.com/' + org + '/' + repo + '/blob/' + branch + '/' + docsPath + '" target="_blank" rel="noopener">View on GitHub</a></p>';
        html += '<pre><code>' + escaped + '</code></pre>';

        document.getElementById("article").innerHTML = html;
    }
}

function setupSidebarForDocs(org, repo, repoData, branch, repoFiles) {
    document.getElementById("sidebar-gh-link").href = "https://github.com/" + org + "/" + repo;

    var siteLink = document.getElementById("site-url-link");
    if (repoData.homepage) {
        siteLink.href = repoData.homepage;
        siteLink.style.display = "";
    } else {
        siteLink.style.display = "none";
    }

    setupNavLink(["topnav-home", "bottomnav-home"], "/" + org + "/" + repo, true);
    setupTopnavLinks(org, repo, branch, repoFiles);
}

async function loadDocsContent(org, repo, docsPath) {
    showView("loading");
    document.getElementById("loading-msg").innerHTML =
        'Loading <strong style="font-family:monospace">' + docsPath + '</strong>…';

    try {
        var repoData = await getRepoMeta(org, repo);
        var branch = repoData.default_branch || "main";

        var repoFiles = { hasDocsFolder: true, licenseFile: null };
        var rootCheckPromise = fetch(GITHUB_API + "/" + org + "/" + repo + "/contents/?ref=" + branch)
            .then(function(r) { return r.ok ? r.json() : []; })
            .then(function(items) {
                if (!Array.isArray(items)) return;
                for (var i = 0; i < items.length; i++) {
                    var name = items[i].name.toLowerCase();
                    if (name === "license") repoFiles.licenseFile = items[i].name;
                }
            })
            .catch(function() {});

        var contentsRes = await fetch(
            GITHUB_API + "/" + org + "/" + repo + "/contents/" + docsPath + "?ref=" + branch
        );
        if (!contentsRes.ok) {
            throw new Error("Path not found: " + docsPath);
        }
        var contentsData = await contentsRes.json();

        currentOrg = org;
        currentRepo = repo;
        currentDocsPath = docsPath;

        await rootCheckPromise;
        setupSidebarForDocs(org, repo, repoData, branch, repoFiles);

        if (Array.isArray(contentsData)) {
            renderDirectoryListing(contentsData, org, repo, docsPath);
        } else if (contentsData.type === "file") {
            await renderDocFile(contentsData, org, repo, branch, docsPath);
        } else {
            throw new Error("Unsupported content type at: " + docsPath);
        }

        showView("docs");
        document.title = docsPath + " — " + org + "/" + repo + " — readme.docs";
        setTimeout(scrollToHash, 0);
    } catch (err) {
        document.getElementById("error-msg").textContent = err.message;
        showView("error");
    }
}

/* ── Navigation handler ── */

document.querySelectorAll("a[data-route]").forEach(function (a) {
    a.addEventListener("click", function (e) {
        e.preventDefault();
        history.pushState(null, "", this.getAttribute("href"));
        onRouteChange();
    });
});

/* ── Hash change handler ── */

function onRouteChange() {
    var route = parseHash();
    if (!route) {
        showView("home");
        document.title = "readme.docs";
        if (observer) observer.disconnect();
        return;
    }
    if (route.docsPath) {
        loadDocsContent(route.org, route.repo, route.docsPath);
    } else {
        loadRepo(route.org, route.repo);
    }
}

window.addEventListener("popstate", onRouteChange);
onRouteChange();

document.getElementById("article").addEventListener("click", function (e) {
    var link = e.target.closest("a");
    if (!link) return;
    var href = link.getAttribute("href");
    if (!href) return;

    if (href.startsWith("#")) {
        e.preventDefault();
        var target = document.getElementById(href.slice(1));
        if (target) {
            target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
        return;
    }

    if (link.hasAttribute("data-internal")) {
        e.preventDefault();
        history.pushState(null, "", href);
        onRouteChange();
        return;
    }

    var self = "/" + currentOrg + "/" + currentRepo;
    var ghUrl = "https://github.com/" + currentOrg + "/" + currentRepo;
    if (href === self || href === ghUrl || href === ghUrl + "/") {
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
    }

    if (
        href.startsWith(ghUrl + "/blob/") ||
        href.startsWith(ghUrl + "/tree/")
    ) {
        return;
    }

    var currentHost = location.origin;
    if (href.startsWith(currentHost + "/")) {
        e.preventDefault();
        history.pushState(null, "", href.replace(currentHost, ""));
        onRouteChange();
        return;
    }
});

function toggleTheme() {
    var isDark = document.body.classList.toggle("dark");
    localStorage.setItem("theme", isDark ? "dark" : "light");
    updateThemeIcon(isDark);
}

function updateThemeIcon(isDark) {
    var icon = document.getElementById("theme-icon");
    if (!icon) return;
    icon.innerHTML = isDark
        ? '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>'
        : '<path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79z"/>';
}

// Load saved theme on startup
(function () {
    var saved = localStorage.getItem("theme");
    if (
        saved === "dark" ||
        (!saved && window.matchMedia("(prefers-color-scheme: dark)").matches)
    ) {
        document.body.classList.add("dark");
        updateThemeIcon(true);
    }
})();

function toggleSidebar() {
    document.getElementById("sidebar").classList.toggle("open");
    document.getElementById("sidebar-overlay").classList.toggle("open");
}

document.getElementById("nav-tree").addEventListener("click", function (e) {
    if (e.target.closest("a.nav-link")) {
        document.getElementById("sidebar").classList.remove("open");
    }
});

function setupStickyTitle() {
    var firstHeading = document.querySelector("#article h1");
    var sticky = document.getElementById("sticky-title");
    if (!firstHeading || !sticky) return;

    sticky.textContent = firstHeading.textContent;

    var obs = new IntersectionObserver(function (entries) {
        sticky.style.display = entries[0].isIntersecting ? "none" : "block";
    }, { threshold: 0 });

    obs.observe(firstHeading);
}
