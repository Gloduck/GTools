<template>
  <div class="code-editor-view app-shell" :class="[`theme-${settings.theme}`, { 'side-panel-hidden': !sidePanelVisible, resizing: sidebarResizing || previewResizing, 'preview-resizing': previewResizing }]" :style="{ '--side-panel-width': `${sidebarWidth}px`, '--preview-pane-width': `${previewWidth}px` }">
    <aside class="activity-bar" :aria-label="tr('nav.main')">
      <button class="activity-button" :class="{ active: activeView === 'explorer' }" :title="tr('activity.explorer')" :aria-label="tr('activity.explorer')" @click="showPanel('explorer')">
        <span class="codicon codicon-files" aria-hidden="true"></span>
      </button>
      <button class="activity-button" :class="{ active: activeView === 'search' }" :title="tr('activity.search')" :aria-label="tr('activity.search')" @click="showPanel('search')">
        <span class="codicon codicon-search" aria-hidden="true"></span>
      </button>
      <button class="activity-button" :class="{ active: activeView === 'changes' }" :title="tr('activity.changes')" :aria-label="tr('activity.changes')" @click="showPanel('changes')">
        <span class="codicon codicon-source-control" aria-hidden="true"></span>
      </button>
      <button class="activity-button" :class="{ active: activeView === 'git' }" :title="tr('git.title')" :aria-label="tr('git.title')" :aria-expanded="activeView === 'git' && sidePanelVisible" aria-controls="git-panel" @click="showPanel('git')">
        <span class="codicon codicon-repo" aria-hidden="true"></span>
      </button>
      <button class="activity-button" :class="{ active: activeView === 'ai' }" :title="tr('activity.ai')" :aria-label="tr('activity.ai')" @click="showPanel('ai')">
        <span class="codicon codicon-sparkle" aria-hidden="true"></span>
      </button>
      <button class="activity-button" :class="{ active: activeView === 'ssh' }" :title="tr('activity.ssh')" :aria-label="tr('activity.ssh')" @click="showPanel('ssh')">
        <span class="codicon codicon-terminal" aria-hidden="true"></span>
      </button>
      <button class="activity-button" :class="{ active: activeView === 'settings' }" :title="tr('activity.settings')" :aria-label="tr('activity.settings')" @click="showPanel('settings')">
        <span class="codicon codicon-settings-gear" aria-hidden="true"></span>
      </button>
    </aside>

    <aside class="side-panel">
      <section v-show="activeView === 'explorer'" class="panel-view active">
        <header class="panel-header">
          <div class="panel-title">
            <p class="eyebrow">{{ tr('activity.explorer') }}</p>
            <h1>{{ tr('panel.files') }}</h1>
            <small class="panel-workspace-name" :title="rootHandle ? rootName : tr('workspace.none')">{{ rootHandle ? rootName : tr('workspace.none') }}</small>
          </div>
          <button class="icon-button" :title="tr('action.refreshTree')" :aria-label="tr('action.refreshTree')" :disabled="!rootHandle" @click="refreshTree">
            <span class="codicon codicon-refresh" aria-hidden="true"></span>
          </button>
        </header>
        <div class="panel-actions">
          <div class="folder-picker">
            <button type="button" :title="tr('action.openFolder')" @click="openFolder">{{ tr('action.openFolder') }}</button>
            <button type="button" class="folder-history-toggle" :title="tr('action.recentFolders')" :aria-label="tr('action.recentFolders')"
                    :aria-expanded="recentFolderMenu?.area === 'sidebar'" aria-controls="recent-folder-menu" @click.stop="toggleRecentFolders($event, 'sidebar')">
              <span class="codicon codicon-chevron-down" aria-hidden="true"></span>
            </button>
          </div>
          <button :title="tr('action.openBrowserFolder')" @click="openBrowserFolder">{{ tr('action.openBrowserFolder') }}</button>
          <button class="danger" :title="tr('action.clearBrowserFolder')" :disabled="rootKind !== 'opfs'" @click="clearBrowserFolder">{{ tr('action.clearBrowserFolder') }}</button>
        </div>
        <nav class="file-tree" :aria-label="tr('panel.files')" @contextmenu.prevent="showContextMenu($event, null)">
          <div v-if="!rootHandle" class="workspace-card">{{ tr('workspace.treeEmpty') }}</div>
          <TreeList v-else :nodes="tree" :depth="0" :active-path="activePath" :collapsed-paths="collapsedPaths" :dirty-paths="dirtyPathSet" @open-file="openFile" @toggle-dir="toggleDirectory" @context-node="showContextMenu" />
        </nav>
      </section>

      <section v-show="activeView === 'search'" class="panel-view active">
        <header class="panel-header">
          <div>
            <p class="eyebrow">{{ tr('activity.search') }}</p>
            <h1>{{ tr('panel.search') }}</h1>
          </div>
          <button class="icon-button" :title="tr('search.clear')" :aria-label="tr('search.clear')" :disabled="!searchQuery && searchResults.length === 0" @click="clearSearchResults">
            <span class="codicon codicon-clear-all" aria-hidden="true"></span>
          </button>
        </header>
        <form class="search-form" @submit.prevent="runGlobalSearch">
          <div class="search-row">
            <input v-model="searchQuery" type="search" :placeholder="tr('search.placeholder')" :disabled="!rootHandle || searchBusy" autocomplete="off" spellcheck="false" />
            <button type="button" class="search-option" :class="{ active: searchMatchCase }" :title="tr('search.matchCase')" :aria-label="tr('search.matchCase')" @click="searchMatchCase = !searchMatchCase">Aa</button>
            <button type="submit" :disabled="!rootHandle || searchBusy || !searchQuery.trim()">{{ searchBusy ? tr('search.running') : tr('search.submit') }}</button>
          </div>
          <div class="search-row replace-row">
            <input v-model="searchReplaceText" type="text" :placeholder="tr('search.replacePlaceholder')" :disabled="!rootHandle || searchBusy" autocomplete="off" spellcheck="false" />
            <button type="button" :disabled="!rootHandle || searchBusy || searchResults.length === 0" @click="replaceAllSearchResults">{{ tr('search.replaceAll') }}</button>
          </div>
        </form>
        <div class="search-results">
          <div v-if="!rootHandle" class="workspace-card">{{ tr('workspace.treeEmpty') }}</div>
          <div v-else-if="searchBusy" class="workspace-card">{{ tr('search.running') }}</div>
          <div v-else-if="searchSearched && searchResults.length === 0" class="workspace-card">{{ tr('search.noResults') }}</div>
          <div v-else-if="!searchSearched" class="workspace-card">{{ tr('search.empty') }}</div>
          <section v-for="result in searchResults" v-else :key="result.path" class="search-result-file">
            <button type="button" class="search-result-file-header" :title="result.path" @click="openFileByPath(result.path)">
              <span class="codicon" :class="getTreeIconClass({ name: result.name, kind: 'file' })" aria-hidden="true"></span>
              <span>{{ result.path }}</span>
              <small>{{ result.matches.length }}</small>
            </button>
            <button v-for="match in result.matches" :key="`${result.path}:${match.lineNumber}:${match.column}`" type="button" class="search-result-match" :title="match.lineText" @click="openSearchResult(result, match)">
              <small>{{ match.lineNumber }}</small>
              <span class="search-result-line">
                <template v-for="(segment, segmentIndex) in getSearchMatchSegments(match)" :key="segmentIndex">
                  <mark v-if="segment.match">{{ segment.text }}</mark>
                  <span v-else>{{ segment.text }}</span>
                </template>
              </span>
            </button>
          </section>
        </div>
      </section>

      <section v-show="activeView === 'changes'" class="panel-view active">
        <header class="panel-header">
          <div>
            <p class="eyebrow">{{ tr('activity.changes') }}</p>
            <h1>{{ tr('panel.changes') }}</h1>
          </div>
          <span class="change-count">{{ dirtyFiles.length }}</span>
        </header>
        <div class="changes-toolbar">
          <label class="change-select-all">
            <input type="checkbox" :checked="allChangesSelected" :disabled="dirtyFiles.length === 0" @change="toggleAllChangesSelection($event.target.checked)" />
            <span>{{ tr('changes.selectAll') }}</span>
          </label>
          <span>{{ tr('changes.selectedCount', { count: selectedChangeFiles.length }) }}</span>
          <button type="button" :disabled="selectedChangeFiles.length === 0" @click="saveSelectedChanges">{{ tr('changes.saveSelected') }}</button>
          <button type="button" :disabled="selectedChangeFiles.length === 0" @click="revertSelectedChanges">{{ tr('changes.revertSelected') }}</button>
        </div>
        <div class="changes-list">
          <div v-if="dirtyFiles.length === 0" class="workspace-card">{{ tr('changes.none') }}</div>
          <div v-for="file in dirtyFiles" :key="file.path" class="change-row" :class="{ active: file.path === activeDiffPath }" :title="tr('changes.openDiff')" role="button" tabindex="0" @click="activateDiff(file.path)" @keydown.enter.prevent="activateDiff(file.path)" @keydown.space.prevent="activateDiff(file.path)" @contextmenu.prevent="showChangesContextMenu($event, file)">
            <input type="checkbox" :checked="selectedChangePaths.has(file.path)" :aria-label="tr('changes.selectChange')" @click.stop @change="toggleChangeSelection(file.path, $event.target.checked)" />
            <span class="codicon" :class="file.deleted ? 'codicon-trash' : 'codicon-diff-modified'" aria-hidden="true"></span>
            <span class="change-main">
              <strong>{{ file.name }}</strong>
              <small>{{ file.deleted ? `${tr('changes.deleted')} · ${file.path}` : file.path }}</small>
            </span>
          </div>
        </div>
      </section>

      <section v-show="activeView === 'git'" id="git-panel" class="panel-view active" :aria-label="tr('git.title')">
        <header class="panel-header">
          <div class="git-header-content">
            <div class="panel-title" :aria-hidden="Boolean(gitActivity)">
              <h1>{{ tr('git.title') }}</h1>
              <small v-if="gitPanel" class="panel-workspace-name" :title="gitPanel.name">{{ gitPanel.name }}</small>
            </div>
            <div v-if="gitActivity" class="git-progress">
              <span class="codicon codicon-loading codicon-modifier-spin" aria-hidden="true"></span>
              <div class="git-progress-copy" role="status">
                <strong :title="gitActivity.title">{{ gitActivity.title }}</strong>
                <span :title="gitActivity.detail">{{ gitActivity.detail }}</span>
              </div>
              <small v-if="gitElapsedSeconds" aria-hidden="true">{{ tr('git.elapsed', { seconds: gitElapsedSeconds }) }}</small>
            </div>
          </div>
          <button v-if="gitPanel?.repository" type="button" class="icon-button" data-git-action="createBranch" :title="tr('git.createBranch')" :aria-label="tr('git.createBranch')" :disabled="!canWriteGit || !gitPanel.worktree?.head.oid" @click="createGitBranch()">
            <span class="codicon codicon-git-branch-create" aria-hidden="true"></span>
          </button>
          <button type="button" class="icon-button" :title="tr('git.refresh')" :aria-label="tr('git.refresh')" :disabled="!gitPanel || gitPanel.loadingRepository || gitPanel.writing" @click="refreshGitPanel()">
            <span class="codicon codicon-refresh" aria-hidden="true"></span>
          </button>
        </header>
        <p v-if="!gitPanel" class="git-message" role="status">{{ tr('git.noWorkspace') }}</p>
        <p v-else-if="gitPanel.repositoryError" class="git-message" role="alert">{{ gitPanel.repositoryError }}</p>
        <div v-else class="git-sections">
          <div class="git-status-panel">
            <template v-if="gitSync?.remotes.length">
              <div class="git-remote-toolbar">
                <button type="button" data-git-action="unpushed" :aria-pressed="gitPanel.onlyUnpushed" :title="tr('git.unpushed')" :disabled="!gitPanel.onlyUnpushed && !gitSync.ahead" @click="toggleUnpushed">
                  <span class="codicon codicon-git-branch" aria-hidden="true"></span>
                  <span class="name">{{ gitCommitTarget }}</span>
                  <span v-if="gitSync.ahead != null">↑{{ gitSync.ahead }} ↓{{ gitSync.behind }}</span>
                </button>
                <button v-for="action in ['fetch', 'pull', 'push']" :key="action" type="button" :data-git-action="action"
                        :disabled="!canRunGitSync(action)"
                        :title="tr('git.' + action)" @click="syncGit(action)">{{ tr('git.' + action) }}</button>
              </div>
              <details class="git-remote-details">
                <summary :title="gitRemote?.url">{{ gitSync.remote }} / {{ gitSync.branch || '—' }}</summary>
                <label v-if="gitSync.remotes.length > 1 || !gitRemote || gitSync.selectedRemote || gitSync.pushRemote !== gitSync.remote" class="setting-row">{{ tr('git.remote') }}
                  <select :value="gitSync.selectedRemote || ''" :disabled="!canSyncGit" @change="loadGitRemote(gitPanel, $event.target.value)">
                    <option value="">{{ tr('git.autoRemote') }}</option>
                    <option v-for="remote in gitSync.remotes" :key="remote.name" :value="remote.name">{{ remote.name }}</option>
                  </select>
                </label>
                <div>{{ gitRemote?.url }}</div>
                <div>{{ tr('git.upstream') }} · {{ gitSync.upstream ? gitSync.upstream.remote + '/' + gitSync.upstream.branch : tr('git.noUpstream') }}</div>
                <div v-if="gitSync.pushUrl && (gitSync.pushRemote !== gitSync.remote || gitSync.pushUrl !== gitRemote?.url)">{{ tr('git.push') }} · {{ gitSync.pushRemote }}/{{ gitSync.pushBranch }} · {{ gitSync.pushUrl }}</div>
                <small>{{ isBackendEnabled() ? tr('git.via', { url: settings.backend.baseUrl }) : tr('git.direct') }}</small>
              </details>
              <p v-if="!gitRemote" class="git-message git-write-error" role="alert">{{ tr('git.missingUpstreamRemote') }}</p>
              <p v-if="gitSync.pushIssue && (gitRemote || gitSync.pushRemote !== gitSync.remote)" class="git-message git-write-error" role="alert">{{ tr('git.push') }} · {{ gitSync.pushRemote }} · {{ tr('git.' + gitSync.pushIssue) }}</p>
            </template>
            <p v-if="gitPanel.remoteError" class="git-message git-write-error" role="alert">{{ gitPanel.remoteError }}</p>
            <form v-if="gitPanel.worktree && !gitPanel.worktree.writeIssue" class="git-commit-form" @submit.prevent="commitGitChanges">
              <textarea v-model="gitPanel.message" rows="2" :aria-label="tr('git.commitMessage')" :placeholder="tr('git.commitMessage')"
                        :disabled="gitPanel.writing" @keydown.ctrl.enter.prevent="commitGitChanges" @keydown.meta.enter.prevent="commitGitChanges"></textarea>
              <button type="submit" class="git-commit-button" :disabled="!canWriteGit || !gitPanel.message.trim() || !gitPanel.worktree.staged.length">
                <span class="codicon codicon-check" aria-hidden="true"></span>{{ tr('git.commitTo', { branch: gitCommitTarget }) }}
              </button>
            </form>
            <p v-if="gitPanel.worktree?.writeIssue" class="git-message" role="status">{{ tr('git.writeUnavailable', { reason: tr('git.' + gitPanel.worktree.writeIssue) }) }}</p>
            <p v-if="gitPanel.writeError" class="git-message git-write-error" role="alert">{{ gitPanel.writeError }}</p>
            <section v-for="group in gitChangeGroups" :key="group.mode" class="git-worktree" :aria-label="tr(group.label)">
              <h2 class="git-section-heading">
                <button type="button" :aria-expanded="gitPanel[group.open]" @click="gitPanel[group.open] = !gitPanel[group.open]">
                  <span class="codicon" :class="gitPanel[group.open] ? 'codicon-chevron-down' : 'codicon-chevron-right'" aria-hidden="true"></span>
                  {{ tr(group.label) }} <small v-if="gitPanel.worktree"><template v-if="gitSelections[group.mode].paths.size">{{ tr('changes.selectedCount', { count: gitSelections[group.mode].paths.size }) }} / </template>{{ gitPanel.worktree[group.files].length }}</small>
                </button>
              </h2>
              <div v-show="gitPanel[group.open]" class="git-worktree-files" @scroll="gitFileMenu = null">
                <p v-if="gitPanel.worktreeError && group.mode === 'worktree'" class="git-message" role="alert">{{ gitPanel.worktreeError }}</p>
                <template v-else-if="gitPanel.worktree">
                  <p v-if="!gitPanel.worktree[group.files].length && (group.mode === 'staged' || !gitPanel.worktree.unavailable.length)" class="git-message">{{ tr(group.empty) }}</p>
                  <ul class="tree-list">
                    <li v-for="file in gitPanel.worktree[group.files]" :key="file.path" class="git-list-row git-change-row"
                        :class="{ selected: gitSelections[group.mode].paths.has(file.path) }"
                        @keydown="onGitChangeKeydown($event, group, file)" @contextmenu.prevent.stop="showGitFileMenu($event, file, group)">
                      <input type="checkbox" class="git-change-checkbox" :aria-label="tr('git.selectPath', { path: file.path })"
                             :checked="gitSelections[group.mode].paths.has(file.path)" @click="toggleGitChangeCheckbox($event, group, file)" />
                      <button type="button" class="tree-row git-file-row" :title="file.path" :aria-pressed="gitSelections[group.mode].paths.has(file.path)"
                              aria-keyshortcuts="Shift+F10" @click="selectGitChange($event, group, file)">
                        <span class="codicon icon" :class="getTreeIconClass(file)" aria-hidden="true"></span>
                        <span class="name">{{ file.name }}</span><small v-if="file.directory">{{ file.directory }}</small>
                        <span class="git-file-change" :class="file.change" :aria-label="tr('git.' + file.change)" :title="tr('git.' + file.change)">{{ gitChangeLetters[file.change] }}</span>
                      </button>
                      <button v-if="!gitPanel.worktree.writeIssue" type="button" class="git-row-action" :disabled="!canWriteGit"
                              :aria-busy="gitPanel.writing?.path === file.path && gitPanel.writing.kind === group.operation"
                              :title="tr(group.mode === 'worktree' ? 'git.stageDisk' : group.action, { path: file.path })" :aria-label="tr(group.action, { path: file.path })" @click="toggleGitStage(file, group.operation)">
                        <span class="codicon" :class="gitPanel.writing?.path === file.path && gitPanel.writing.kind === group.operation
                          ? 'codicon-loading codicon-modifier-spin' : group.icon" aria-hidden="true"></span>
                      </button>
                      <button type="button" class="git-row-action git-change-more" aria-haspopup="menu"
                              :aria-expanded="gitFileMenu?.group === group && gitFileMenu.file.path === file.path"
                              :aria-label="tr('git.changeActionsFor', { path: file.path })" :title="tr('git.changeActionsFor', { path: file.path })"
                              @click.stop="showGitFileMenu($event, file, group)">
                        <span class="codicon codicon-more" aria-hidden="true"></span>
                      </button>
                    </li>
                  </ul>
                  <details v-if="group.mode === 'worktree' && gitPanel.worktree.unavailable.length" class="git-unavailable">
                    <summary>{{ tr('git.unknownPaths', { count: gitPanel.worktree.unavailable.length }) }}</summary>
                    <div v-for="file in gitPanel.worktree.unavailable" :key="file.path" class="git-unavailable-row" :title="file.path + ' · ' + (file.reason || tr('git.' + file.change))">
                      <span>{{ file.path }}</span><small>{{ tr('git.' + file.change) }}</small>
                    </div>
                  </details>
                </template>
              </div>
            </section>
          </div>
          <section class="git-branch-panel" :aria-label="tr('git.branches')">
            <h2 class="git-section-heading">{{ tr('git.branches') }}</h2>
            <p v-if="gitPanel.branchesError" class="git-message" role="alert">{{ gitPanel.branchesError }}</p>
            <ul class="tree-list git-branch-list">
              <li v-for="branch in gitPanel.branches" :key="branch.ref" class="git-list-row" :class="{ selected: gitPanel.branchRef === branch.ref }">
                <button class="tree-row git-branch-row" type="button" :aria-pressed="gitPanel.branchRef === branch.ref" :title="branch.ref" @click="selectGitBranch(branch.ref)">
                  <span class="codicon icon" :class="branch.remote ? 'codicon-cloud' : 'codicon-git-branch'" aria-hidden="true"></span>
                  <span class="name">{{ branch.name }}</span>
                  <small v-if="gitPanel.currentBranch === branch.ref">{{ tr('git.currentBranch') }}</small>
                </button>
                <button v-if="branch.ref.startsWith('refs/heads/') && branch.ref !== gitPanel.currentBranch"
                        type="button" class="git-row-action" :disabled="!canWriteGit || !gitPanel.worktree.head.oid || gitPanel.worktree.head.ref === 'HEAD'"
                        :title="tr('git.switchTo', { name: branch.name })" :aria-label="tr('git.switchTo', { name: branch.name })" @click="switchGitBranch(branch)">
                  <span class="codicon codicon-arrow-swap" aria-hidden="true"></span>
                </button>
              </li>
            </ul>
            <h3 v-if="gitPanel.branchRef" class="git-history-heading">{{ tr(gitPanel.onlyUnpushed ? 'git.unpushed' : 'git.commits') }} <span>{{ gitPanel.branches.find(branch => branch.ref === gitPanel.branchRef)?.name }}</span>
              <button v-if="selectedGitCommit" type="button" class="git-inline-action" :disabled="!canWriteGit" :title="tr('git.branchFromCommit')" :aria-label="tr('git.branchFromCommit')" @click="createGitBranch(selectedGitCommit.oid)">
                <span class="codicon codicon-git-branch-create" aria-hidden="true"></span>
              </button>
            </h3>
            <div class="git-list" @scroll="gitFileMenu = null">
              <p v-if="gitPanel.historyError" class="git-message" role="alert">{{ gitPanel.historyError }}</p>
              <ol class="tree-list" :aria-label="tr('git.commits')">
                <li v-for="item in gitPanel.commits" :key="item.oid">
                  <div class="git-list-row" :class="{ selected: gitPanel.revision === item.oid }">
                    <button type="button" class="tree-row git-commit-row" :aria-expanded="gitPanel.revision === item.oid" :title="item.commit.message.trim() + '\n' + item.oid" @click="selectGitCommit(item.oid)">
                      <span class="codicon chevron" :class="gitPanel.revision === item.oid ? 'codicon-chevron-down' : 'codicon-chevron-right'" aria-hidden="true"></span>
                      <span class="codicon codicon-git-commit git-commit-icon" aria-hidden="true"></span>
                      <span class="git-commit-copy">
                        <strong>{{ item.commit.message.split('\n')[0] || item.oid.slice(0, 8) }}</strong>
                        <small><span>{{ item.commit.author.name }} · {{ formatHistoryTime(item.commit.author.timestamp * 1000) }}</span><code>{{ item.oid.slice(0, 8) }}</code></small>
                      </span>
                    </button>
                    <button v-if="selectedGitCommit && gitPanel.revision !== item.oid" type="button" class="git-row-action" :title="tr('git.compareWith', { ref: gitPanel.revision.slice(0, 8) })" :aria-label="tr('git.compareWith', { ref: gitPanel.revision.slice(0, 8) })" @click="selectGitCommit(item.oid, gitPanel.revision)">
                      <span class="codicon codicon-git-compare" aria-hidden="true"></span>
                    </button>
                  </div>
                  <div v-if="gitPanel.revision === item.oid" class="git-commit-files">
                    <div v-if="gitPanel.baseRef" class="git-base">
                      <span>{{ tr('git.base', { ref: gitPanel.baseRef.slice(0, 8) }) }}</span>
                      <button type="button" class="git-inline-action" :title="tr('git.resetBase')" :aria-label="tr('git.resetBase')" @click="gitPanel.baseRef = ''">
                        <span class="codicon codicon-close" aria-hidden="true"></span>
                      </button>
                    </div>
                    <p v-if="gitPanel.filesError" class="git-message" role="alert">{{ gitPanel.filesError }}</p>
                    <p v-else-if="gitPanel.loadingFiles" class="git-message">{{ tr('git.loading') }}</p>
                    <p v-else-if="!gitPanel.files.length" class="git-message">{{ tr('git.noFiles') }}</p>
                    <ul v-else class="tree-list" :aria-label="tr('git.files')">
                      <li v-for="file in gitPanel.files" :key="file.path" class="git-list-row" :class="{ selected: activeGitTab?.revision === item.oid && activeGitTab.file.path === file.path }" @contextmenu.prevent="showGitFileMenu($event, file)">
                        <button type="button" class="tree-row git-file-row" :disabled="!editor" :title="file.path" @click="openGitFile(file)">
                          <span class="codicon icon" :class="getTreeIconClass(file)" aria-hidden="true"></span>
                          <span class="name">{{ file.name }}</span>
                          <small v-if="file.directory">{{ file.directory }}</small>
                          <span class="git-file-change" :class="file.change" :aria-label="tr('git.' + file.change)" :title="tr('git.' + file.change)">{{ gitChangeLetters[file.change] }}</span>
                        </button>
                        <button v-if="file.after" type="button" class="git-row-action" aria-haspopup="menu" :aria-expanded="gitFileMenu?.file === file" :title="tr('git.fileActions')" :aria-label="tr('git.fileActions')" :disabled="!editor" @click.stop="showGitFileMenu($event, file)">
                          <span class="codicon codicon-more" aria-hidden="true"></span>
                        </button>
                      </li>
                    </ul>
                  </div>
                </li>
              </ol>
              <p v-if="gitPanel.loadingHistory" class="git-message" role="status">{{ tr('git.loading') }}</p>
              <button v-else-if="gitPanel.hasMore" type="button" class="tree-row git-more" @click="loadGitCommits(true)">
                <span class="codicon codicon-ellipsis" aria-hidden="true"></span>{{ tr('git.more') }}
              </button>
            </div>
          </section>
        </div>
      </section>

      <section v-show="activeView === 'ai'" class="panel-view active ai-panel-view">
        <header class="panel-header ai-panel-header">
          <div>
            <p class="eyebrow">{{ tr('activity.ai') }}</p>
            <h1>{{ tr('panel.ai') }}</h1>
            <span class="ai-context-length">{{ tr('ai.contextLength', { count: aiContextLength }) }}</span>
          </div>
          <div class="ai-header-actions">
            <button ref="localStatusButton" type="button" class="icon-button local-status-button" :class="`local-status-${localConnectionStatus}`" :title="`${tr('local.title')} · ${tr(`local.status.${localConnectionStatus}`)}`" :aria-label="tr('local.title')" :aria-description="tr(`local.status.${localConnectionStatus}`)" :aria-expanded="localDialog.visible" aria-haspopup="dialog" @click="openLocalDialog">
              <span class="codicon codicon-device-desktop" aria-hidden="true"></span>
              <span class="local-status-dot" aria-hidden="true"></span>
            </button>
            <button type="button" class="icon-button browser-status-button" :class="'browser-status-' + browserConnectionStatus" :title="tr('settings.browserHelper') + ' · ' + browserStatusText" :aria-label="tr('settings.browserHelper')" :aria-description="browserStatusText" :aria-expanded="browserDialog.visible" aria-haspopup="dialog" @click="openBrowserDialog">
              <span class="codicon codicon-globe" aria-hidden="true"></span>
              <span class="browser-status-dot" aria-hidden="true"></span>
            </button>
            <button class="icon-button" :title="tr('ai.switchSession')" :aria-label="tr('ai.switchSession')" @click.stop="openAiHistory">
              <span class="codicon codicon-history" aria-hidden="true"></span>
            </button>
            <button class="icon-button" :title="tr('ai.newSession')" :aria-label="tr('ai.newSession')" :disabled="!activeAiSession" @click="createAiSessionAndActivate">
              <span class="codicon codicon-add" aria-hidden="true"></span>
            </button>
            <button class="icon-button" :title="tr('ai.stop')" :aria-label="tr('ai.stop')" :disabled="!aiBusy" @click="stopAiTask">
              <span class="codicon codicon-debug-stop" aria-hidden="true"></span>
            </button>
          </div>
        </header>
        <div class="ai-session-toolbar" @click.stop>
          <div class="ai-session-identity">
            <input v-if="aiSessionTitleEditing" ref="aiSessionTitleInput" v-model="aiSessionTitle" class="ai-session-title-input" type="text" maxlength="80" :placeholder="tr('ai.sessionNamePlaceholder')" @blur="finishAiSessionTitleEdit" @keydown.enter.prevent="finishAiSessionTitleEdit" @keydown.esc.prevent="finishAiSessionTitleEdit" />
            <button v-else type="button" class="ai-session-title-button" :title="tr('ai.editSessionName')" @click="startAiSessionTitleEdit">
              {{ aiSessionTitle || tr('ai.newSessionDraft') }}
            </button>
            <div class="ai-session-meta">
              <span class="ai-session-save-status" :class="{ saved: activeAiSession && aiSessionSaved }">
                <span class="ai-session-status-dot" aria-hidden="true"></span>
                {{ activeAiSession ? (aiSessionSaved ? tr('ai.savedSession') : tr('ai.temporarySession')) : tr('ai.sessionDraft') }}
              </span>
              <span>{{ aiSessionAgentModel || tr('ai.noModel') }}</span>
              <span>{{ tr('ai.messageCount', { count: aiMessages.length }) }}</span>
            </div>
          </div>
          <button type="button" class="icon-button" :title="tr('ai.generateSessionName')" :aria-label="tr('ai.generateSessionName')" :disabled="aiBusy || aiMessages.length === 0" @click="generateAiSessionTitle">
            <span class="codicon" :class="activeAiSession?.titleBusy ? 'codicon-loading codicon-modifier-spin' : 'codicon-sparkle'" aria-hidden="true"></span>
          </button>
          <button type="button" class="icon-button" :class="{ active: aiSessionMenuVisible }" :title="tr('ai.moreActions')" :aria-label="tr('ai.moreActions')" @click="aiSessionMenuVisible = !aiSessionMenuVisible">
            <span class="codicon codicon-ellipsis" aria-hidden="true"></span>
          </button>
          <div v-if="aiSessionMenuVisible" class="ai-session-menu" role="menu" @click.stop>
            <label class="ai-session-menu-save">
              <input v-model="aiSessionSaved" type="checkbox" />
              <span>
                <strong>{{ tr('ai.saveSession') }}</strong>
                <small>{{ activeAiSession ? (aiSessionSaved ? tr('ai.savedSessionHint') : tr('ai.temporarySessionHint')) : tr('ai.sessionDraftSaveHint') }}</small>
              </span>
            </label>
            <div class="context-separator" aria-hidden="true"></div>
            <button type="button" role="menuitem" :disabled="aiBusy || aiMessages.length === 0" @click="runAiSessionMenuAction('compress')">{{ tr('ai.compressContext') }}</button>
            <button type="button" role="menuitem" :disabled="aiBusy || !canResetAiConversation" @click="runAiSessionMenuAction('reset')">{{ tr('ai.resetConversation') }}</button>
            <div class="context-separator" aria-hidden="true"></div>
            <button type="button" role="menuitem" class="danger" :disabled="aiBusy || !activeAiSession" @click="runAiSessionMenuAction('delete')">{{ tr('ai.deleteSession') }}</button>
          </div>
        </div>
        <div class="ai-chat">
          <component is="style" data-markdown-renderer>{{ MarkdownUtils.style }}</component>
          <div ref="aiMessagesEl" class="ai-chat-messages" @scroll.passive="handleAiMessagesScroll" @wheel.passive="handleAiMessagesWheel" @load.capture="scrollAiMessagesToBottom()">
            <div v-if="aiMessages.length === 0" class="workspace-card">{{ tr('ai.empty') }}</div>
            <article v-for="message in visibleAiMessages" :key="message.id" class="ai-message" :class="`ai-message-${message.role}`">
              <template v-if="message.role === 'tool' && message.tool">
                <button type="button" class="ai-tool-toggle" @click="message.expanded = !message.expanded">
                  <span>{{ tr('ai.role.tool') }} · {{ message.tool.name }} · {{ message.tool.pending ? tr('ai.toolRunning') : (message.tool.interrupted ? tr('ai.toolInterrupted') : message.tool.cancelled ? tr('ai.toolCancelled') : (message.tool.ok ? tr('ai.toolSuccess') : tr('ai.toolError'))) }} · {{ message.tool.batchIndex }}/{{ message.tool.batchSize }}</span>
                  <span class="codicon" :class="message.tool.pending ? 'codicon-loading codicon-modifier-spin' : (message.tool.cancelled ? 'codicon-circle-slash' : (message.expanded ? 'codicon-chevron-down' : 'codicon-chevron-right'))" aria-hidden="true"></span>
                </button>
                <div class="ai-message-content" v-html="renderAiMarkdown(message)"></div>
                <button v-if="browserConnection && message.tool.name === 'browser_open' && message.tool.result?.ok && message.tool.result.tab_id"
                        type="button" class="ai-browser-open" @click="viewBrowserTab(message.tool.result.tab_id)">
                  <span class="codicon codicon-globe" aria-hidden="true"></span>{{ tr('ai.viewWebPage') }}
                </button>
                <button v-if="message.imagePreview" type="button" class="ai-image-result" :title="message.imagePreview.path" @click="openFileByPath(message.imagePreview.path)">
                  <img :src="message.imagePreview.objectUrl" :alt="message.imagePreview.path" />
                  <span>{{ message.imagePreview.path }}</span>
                </button>
                <div v-if="message.expanded" class="ai-tool-details">
                  <div>
                    <strong>{{ tr('ai.toolArgs') }}</strong>
                    <pre>{{ formatJsonForDisplay(message.tool.args) }}</pre>
                  </div>
                  <div>
                    <strong>{{ tr('ai.toolResult') }}</strong>
                    <pre>{{ message.tool.pending ? tr('ai.toolRunning') : formatJsonForDisplay(message.tool.result) }}</pre>
                  </div>
                </div>
              </template>
              <template v-else>
                <strong>{{ tr(`ai.role.${message.role}`) }}</strong>
                <div v-if="message.role === 'user'" class="ai-message-content ai-message-plain">{{ message.content }}</div>
                <div v-else class="ai-message-content" @click="copyAiCode" v-html="renderAiMarkdown(message)"></div>
              </template>
              <div v-if="message.sources?.length" class="ai-message-sources">
                <strong>{{ tr('ai.webSearch.sources') }}</strong>
                <a v-for="(source, index) in message.sources" :key="source.url" :href="source.url" :title="source.url" target="_blank" rel="noopener noreferrer">[{{ index + 1 }}] {{ source.title }}</a>
              </div>
            </article>
            <div v-if="activeAiSession?.interactionDialog?.visible" class="ai-interaction-dialog-container" role="presentation">
              <form class="ai-interaction-dialog" role="dialog" aria-modal="false" aria-labelledby="ai-interaction-dialog-title" @submit.prevent="submitAiInteraction(activeAiSession)" @keydown.esc.prevent.stop="cancelAiInteraction(activeAiSession)" @click.stop>
                <div class="editor-dialog-header">
                  <span class="codicon" :class="activeAiSession.interactionDialog.mode === 'confirm' ? 'codicon-warning' : 'codicon-question'" aria-hidden="true"></span>
                  <h2 id="ai-interaction-dialog-title">{{ activeAiSession.interactionDialog.title }}</h2>
                </div>
                <p class="editor-dialog-message">{{ activeAiSession.interactionDialog.message }}</p>
                <div v-if="activeAiSession.interactionDialog.mode === 'question' && activeAiSession.interactionDialog.options.length" class="editor-dialog-question-options">
                  <button v-for="option in activeAiSession.interactionDialog.options" :key="option.label" type="button" class="editor-dialog-choice" :class="{ selected: activeAiSession.interactionDialog.selectedOption?.label === option.label }" @click="selectAiInteractionOption(activeAiSession, option)">
                    <strong>{{ option.label }}</strong>
                    <small v-if="option.description">{{ option.description }}</small>
                  </button>
                </div>
                <label v-if="activeAiSession.interactionDialog.mode === 'question'" class="editor-dialog-input-row">
                  <span>{{ tr(activeAiSession.interactionDialog.options.length ? 'ai.askUser.customAnswerLabel' : 'ai.askUser.answerLabel') }}</span>
                  <textarea ref="aiInteractionInput" v-model="activeAiSession.interactionDialog.customValue" rows="3" :placeholder="tr('ai.askUser.customAnswerPlaceholder')" autocomplete="off" spellcheck="false" @input="activeAiSession.interactionDialog.selectedOption = null" @keydown="handleAiQuestionKeydown($event, activeAiSession)"></textarea>
                </label>
                <label v-else-if="activeAiSession.interactionDialog.commandAction" class="editor-dialog-input-row">
                  <span>{{ tr('commandApproval.userFeedback') }}</span>
                  <textarea v-model="activeAiSession.interactionDialog.customValue" rows="2" :placeholder="tr('commandApproval.userFeedbackHint')"></textarea>
                </label>
                <div class="editor-dialog-actions">
                  <button type="button" @click="cancelAiInteraction(activeAiSession)">{{ activeAiSession.interactionDialog.cancelLabel }}</button>
                  <button ref="aiInteractionPrimaryButton" type="submit" class="primary" :class="{ danger: activeAiSession.interactionDialog.tone === 'danger' }" :disabled="activeAiSession.interactionDialog.mode === 'question' && !activeAiSession.interactionDialog.selectedOption && !activeAiSession.interactionDialog.customValue.trim()">{{ activeAiSession.interactionDialog.confirmLabel }}</button>
                </div>
              </form>
            </div>
          </div>
          <form class="ai-chat-form" @submit.prevent="sendAiPrompt">
            <textarea v-model="aiPrompt" :placeholder="tr('ai.placeholder')" rows="4" @keydown="handleAiPromptKeydown" @paste="handleAiPromptPaste"></textarea>
            <input ref="aiAttachmentInput" class="ai-attachment-input" type="file" multiple @change="handleAiAttachmentSelection" />
            <div v-if="aiAttachments.length" class="ai-attachment-list">
              <span v-for="attachment in aiAttachments" :key="attachment.id" class="ai-attachment-chip" :title="attachment.name">
                <span class="codicon" :class="attachment.kind === 'image' ? 'codicon-file-media' : 'codicon-file-code'" aria-hidden="true"></span>
                <span>{{ attachment.name }}</span>
                <small>{{ FileUtils.formatFileSize(attachment.size) }}</small>
                <button type="button" :title="tr('ai.removeAttachment', { name: attachment.name })" :aria-label="tr('ai.removeAttachment', { name: attachment.name })" @click="removeAiAttachment(attachment.id)">×</button>
              </span>
            </div>
            <div class="ai-chat-submit-row">
              <button type="button" class="ai-attach-button" :title="tr('ai.attachFiles')" :aria-label="tr('ai.attachFiles')" :disabled="aiAttachments.length >= AI_ATTACHMENT_MAX_COUNT" @click="aiAttachmentInput?.click()">
                <span class="codicon codicon-attach" aria-hidden="true"></span>
              </button>
              <button type="submit" :disabled="!aiCanSend || (!aiPrompt.trim() && aiAttachments.length === 0)">{{ aiBusy && !aiPrompt.trim() && aiAttachments.length === 0 ? tr('ai.running') : tr('ai.send') }}</button>
            </div>
            <small v-if="activeAiSession?.agent.run?.stopKind" class="ai-interrupt-hint" role="status">{{ tr('ai.waitingForHandoff') }}</small>
            <div class="ai-chat-options">
              <label>
                <span>{{ tr('ai.agentModel') }}</span>
                <select v-model="aiSessionAgentModel" :disabled="aiBusy">
                  <option v-for="model in aiAgentModelOptions" :key="`chat-agent-${model}`" :value="model">{{ model }}</option>
                </select>
              </label>
              <label>
                <span>{{ tr('ai.reasoningEffort') }}</span>
                <select v-model="aiSessionReasoningEffort" :disabled="aiBusy">
                  <option v-for="effort in aiReasoningEfforts" :key="effort" :value="effort">{{ tr(`ai.reasoning.${effort}`) }}</option>
                </select>
              </label>
            </div>
          </form>
        </div>
        <aside v-if="aiHistoryVisible" class="ai-history-drawer" :aria-label="tr('ai.sessions')" @click.stop @keydown.esc.prevent.stop="closeAiHistory">
          <header class="ai-history-header">
            <div>
              <p class="eyebrow">{{ tr('ai.sessions') }}</p>
              <h2>{{ tr('ai.sessions') }}</h2>
            </div>
            <button type="button" class="icon-button" :title="tr('ai.closeHistory')" :aria-label="tr('ai.closeHistory')" @click="closeAiHistory">
              <span class="codicon codicon-close" aria-hidden="true"></span>
            </button>
          </header>
          <div class="ai-history-search">
            <span class="codicon codicon-search" aria-hidden="true"></span>
            <input ref="aiHistorySearchInput" v-model="aiHistoryQuery" type="search" :placeholder="tr('ai.searchHistory')" autocomplete="off" spellcheck="false" />
          </div>
          <div class="ai-history-list">
            <div v-if="aiHistoryGroups.length === 0" class="workspace-card">{{ tr('ai.noMatchingSessions') }}</div>
            <section v-for="group in aiHistoryGroups" :key="group.label" class="ai-history-group">
              <h3>{{ group.label }}</h3>
              <article v-for="session in group.sessions" :key="session.id" class="ai-history-item" :class="{ active: session.id === activeAiSessionId }">
                <button type="button" class="ai-history-item-main" @click="activateAiHistorySession(session.id)">
                  <strong>{{ session.title }}</strong>
                  <small>
                    <span v-if="session.busy || session.titleBusy" class="codicon codicon-loading codicon-modifier-spin" aria-hidden="true"></span>
                    {{ formatAiSessionState(session) }} · {{ tr('ai.messageCount', { count: session.messages.length }) }} · {{ formatHistoryTime(session.updatedAt) }}
                  </small>
                </button>
                <button type="button" class="ai-history-delete" :title="tr('ai.deleteSession')" :aria-label="tr('ai.deleteSession')" :disabled="session.busy || session.titleBusy || session.agent.submission" @click="deleteAiSessionById(session.id)">
                  <span class="codicon codicon-trash" aria-hidden="true"></span>
                </button>
              </article>
            </section>
          </div>
        </aside>
      </section>

      <section v-show="activeView === 'ssh'" class="panel-view active">
        <header class="panel-header">
          <div>
            <p class="eyebrow">{{ tr('activity.ssh') }}</p>
            <h1>{{ tr('panel.ssh') }}</h1>
          </div>
          <button class="icon-button" :title="tr('ssh.add')" :aria-label="tr('ssh.add')" :disabled="!sshFeatureEnabled" @click="openCreateSshDialog">
            <span class="codicon codicon-add" aria-hidden="true"></span>
          </button>
        </header>
        <div v-if="!sshFeatureEnabled" class="workspace-card ssh-disabled-card">
          <strong>{{ tr('ssh.disabledTitle') }}</strong>
          <small>{{ tr('ssh.disabledDescription') }}</small>
        </div>
        <div class="ssh-list">
          <div v-if="settings.ssh.connections.length === 0" class="workspace-card">{{ tr('ssh.empty') }}</div>
          <article v-for="connection in settings.ssh.connections" :key="connection.id" class="ssh-card" :class="{ active: isSshConnected(connection.id) }">
            <div class="ssh-card-main">
              <span class="codicon" :class="isSshConnected(connection.id) ? 'codicon-debug-console' : 'codicon-terminal'" aria-hidden="true"></span>
              <div>
                <strong>{{ connection.name || connection.host }}</strong>
                <small>{{ connection.username }}@{{ connection.host }}:{{ connection.port || 22 }}</small>
              </div>
            </div>
            <div class="ssh-card-meta">
              <span>{{ tr(isSshConnected(connection.id) ? 'ssh.connected' : 'ssh.disconnected') }}</span>
              <span>{{ tr(connection.exposeToAi ? 'ssh.aiExposed' : 'ssh.aiHidden') }}</span>
            </div>
            <div class="ssh-card-actions">
              <button type="button" :disabled="!sshFeatureEnabled || isSshConnected(connection.id)" @click="connectSshConfig(connection)">{{ tr('ssh.connect') }}</button>
              <button type="button" :disabled="!isSshConnected(connection.id)" @click="disconnectSshConfig(connection.id)">{{ tr('ssh.disconnect') }}</button>
              <button type="button" :disabled="!sshFeatureEnabled || !isWorkspaceLoaded()" @click="openSftpDialog('upload', connection)">{{ tr('sftp.upload') }}</button>
              <button type="button" :disabled="!sshFeatureEnabled || !isWorkspaceLoaded()" @click="openSftpDialog('download', connection)">{{ tr('sftp.download') }}</button>
              <button type="button" :disabled="!sshFeatureEnabled" @click="openEditSshDialog(connection)">{{ tr('ssh.edit') }}</button>
              <button type="button" class="danger" :disabled="isSshConnected(connection.id)" @click="deleteSshConfig(connection.id)">{{ tr('ssh.delete') }}</button>
            </div>
          </article>
        </div>
        <section class="sftp-task-panel">
          <button type="button" class="sftp-task-toggle" @click="sftpTasksCollapsed = !sftpTasksCollapsed">
            <span>{{ tr('sftp.tasks') }} · {{ sftpTasks.length }}</span>
            <span class="codicon" :class="sftpTasksCollapsed ? 'codicon-chevron-right' : 'codicon-chevron-down'" aria-hidden="true"></span>
          </button>
          <div v-if="!sftpTasksCollapsed" class="sftp-task-list">
            <div v-if="sftpTasks.length === 0" class="workspace-card">{{ tr('sftp.noTasks') }}</div>
            <article v-for="task in sftpTasks" :key="task.id" class="sftp-task-card" :class="`sftp-task-${task.status}`">
              <div class="sftp-task-main">
                <strong>{{ tr(task.type === 'upload' ? 'sftp.upload' : 'sftp.download') }} · {{ task.connectionName }}</strong>
                <small>{{ task.localPath }} ⇄ {{ task.remotePath }}</small>
              </div>
              <div class="sftp-task-meta">
                <span>{{ tr(`sftp.status.${task.status}`) }}</span>
                <span>{{ formatSftpTaskProgress(task) }}</span>
              </div>
              <progress :value="task.total ? task.loaded : 0" :max="task.total || 1"></progress>
              <p v-if="task.error" class="sftp-task-error">{{ task.error }}</p>
              <button type="button" class="small-button" :disabled="!canCancelSftpTask(task)" @click="cancelSftpTask(task.id)">{{ tr('sftp.cancel') }}</button>
            </article>
          </div>
        </section>
      </section>

      <section v-show="activeView === 'settings'" class="panel-view active">
        <header class="panel-header">
          <div>
            <p class="eyebrow">{{ tr('panel.settings') }}</p>
            <h1>{{ tr('panel.settings') }}</h1>
          </div>
        </header>
        <div class="settings-list">
          <label class="setting-row">
            <span>{{ tr('settings.theme') }}</span>
            <select v-model="settings.theme" @change="applyTheme">
              <option value="vs-dark">{{ tr('theme.darkModern') }}</option>
              <option value="vs">{{ tr('theme.lightModern') }}</option>
              <option value="hc-black">{{ tr('theme.highContrast') }}</option>
            </select>
          </label>
          <label class="setting-row">
            <span>{{ tr('settings.locale') }}</span>
            <select :value="getCurrentLocale()" @change="applyLocale($event.target.value)">
              <option value="zh-CN">{{ tr('locale.zhCN') }}</option>
              <option value="en-US">{{ tr('locale.enUS') }}</option>
            </select>
          </label>
          <section class="setting-row keybinding-card" :aria-label="tr('git.author')">
            <div class="setting-title-row">
              <span>{{ tr('git.author') }}</span>
            </div>
            <label class="setting-row">
              <span>{{ tr('git.authorName') }}</span>
              <input ref="gitAuthorNameInput" v-model="settings.git.name" spellcheck="false" :placeholder="gitPanel?.repositoryAuthor?.name || 'user.name'"
                     :aria-invalid="gitAuthorInvalidField === 'name'" @input="gitAuthorInvalidField = ''" />
            </label>
            <label class="setting-row">
              <span>{{ tr('git.authorEmail') }}</span>
              <input ref="gitAuthorEmailInput" v-model="settings.git.email" type="email" spellcheck="false" :placeholder="gitPanel?.repositoryAuthor?.email || 'user.email'"
                     :aria-invalid="gitAuthorInvalidField === 'email'" @input="gitAuthorInvalidField = ''" />
            </label>
            <small class="setting-hint">{{ tr('settings.gitAuthorHint') }}</small>
            <small v-if="gitAuthorInvalidField" role="alert">{{ tr('git.invalidAuthor') }}</small>
          </section>
          <section ref="gitCredentialsSection" class="setting-row keybinding-card" :aria-label="tr('git.credentials')">
            <div class="setting-title-row">
              <span>{{ tr('git.credentials') }}</span>
              <button type="button" class="git-inline-action" :aria-label="tr('git.addCredential')" :title="tr('git.addCredential')" @click="addGitCredential()"><span class="codicon codicon-add"></span></button>
            </div>
            <small class="setting-hint">{{ tr('git.credentialHint') }}</small>
            <div v-for="(credential, index) in settings.git.credentials" :key="index" class="setting-row git-credential">
              <div class="setting-title-row">
                <input v-model.trim="credential.host" :aria-label="tr('git.host')" spellcheck="false" placeholder="github.com" />
                <button type="button" class="git-inline-action" :aria-label="tr('git.removeCredential')" :title="tr('git.removeCredential')" @click="settings.git.credentials.splice(index, 1)"><span class="codicon codicon-trash"></span></button>
              </div>
              <small v-if="credential.host && !validGitHost(credential)" role="alert">{{ tr('git.invalidHost') }}</small>
              <input v-model.trim="credential.username" :aria-label="tr('git.username')" :placeholder="tr('git.username')" autocomplete="off" spellcheck="false" />
              <input v-model.trim="credential.token" type="password" aria-label="Token" placeholder="Token" autocomplete="new-password" />
            </div>
          </section>
          <section class="setting-row keybinding-card">
            <div class="setting-title-row">
              <span>{{ tr('settings.ai') }}</span>
            </div>
            <label class="setting-row">
              <span>{{ tr('settings.aiApiKey') }}</span>
              <input v-model="settings.ai.apiKey" type="password" autocomplete="off" spellcheck="false" :placeholder="tr('settings.aiApiKeyPlaceholder')" />
            </label>
            <label class="setting-row">
              <span>{{ tr('settings.aiBaseUrl') }}</span>
              <input v-model="settings.ai.baseUrl" spellcheck="false" />
            </label>
            <label class="setting-row">
              <span>{{ tr('settings.npmRegistryUrl') }}</span>
              <input v-model="settings.ai.npmRegistryUrl" type="url" spellcheck="false" placeholder="https://registry.npmjs.org" />
            </label>
            <small class="setting-hint">{{ tr('settings.npmRegistryHint') }}</small>
            <button type="button" class="setting-action-button" :disabled="aiModelsLoading || !settings.ai.apiKey.trim()" @click="fetchAiModels">
              {{ aiModelsLoading ? tr('settings.aiModelsLoading') : tr('settings.aiFetchModels') }}
            </button>
            <label class="setting-row">
              <span>{{ tr('settings.aiCompletionModel') }}</span>
              <input v-model="settings.ai.completionModel" list="ai-model-options" spellcheck="false" />
            </label>
            <label class="setting-row">
              <span>{{ tr('settings.aiImageModel') }}</span>
              <input v-model="settings.ai.imageModel" list="ai-model-options" spellcheck="false" />
            </label>
            <label class="setting-row">
              <span>{{ tr('settings.aiReviewModel') }}</span>
              <input v-model="settings.ai.reviewModel" list="ai-model-options" spellcheck="false" />
              <small class="setting-hint">{{ tr('settings.aiReviewModelHint') }}</small>
            </label>
            <label class="setting-row">
              <span>{{ tr('settings.aiAgentModel') }}</span>
              <input v-model="settings.ai.agentModels" spellcheck="false" :placeholder="tr('settings.aiAgentModelsPlaceholder')" @change="normalizeAgentModelsInput" />
            </label>
            <div class="setting-inline-row">
              <select v-model="agentModelToAdd" :aria-label="tr('settings.aiAgentModelToAdd')">
                <option value="">{{ tr('settings.aiAgentModelToAdd') }}</option>
                <option v-for="model in aiModelOptions" :key="`add-agent-${model}`" :value="model">{{ model }}</option>
              </select>
              <button type="button" :disabled="!agentModelToAdd" @click="addAgentModelFromSelect">{{ tr('settings.aiAddAgentModel') }}</button>
            </div>
            <datalist id="ai-model-options">
              <option v-for="model in aiModelOptions" :key="model" :value="model"></option>
            </datalist>
            <label class="setting-row">
              <span>{{ tr('settings.aiGlobalPrompt') }}</span>
              <textarea v-model="settings.ai.globalPrompt" rows="6" spellcheck="false" :maxlength="AI_GLOBAL_PROMPT_MAX_CHARS" :placeholder="tr('settings.aiGlobalPromptPlaceholder')"></textarea>
              <small class="setting-hint">{{ tr('settings.aiGlobalPromptHint', { count: settings.ai.globalPrompt.length, max: AI_GLOBAL_PROMPT_MAX_CHARS }) }}</small>
            </label>
            <label class="setting-row checkbox-row">
              <input v-model="settings.ai.autoSaveSessions" type="checkbox" />
              <span>{{ tr('settings.aiAutoSaveSessions') }}</span>
            </label>
            <label class="setting-row checkbox-row">
              <input v-model="settings.ai.keepScreenAwake" type="checkbox" :disabled="!screenWakeLockSupported" />
              <span>{{ tr('settings.aiKeepScreenAwake') }}</span>
            </label>
            <small v-if="!screenWakeLockSupported || screenWakeLockInterrupted" class="setting-hint">
              {{ tr(screenWakeLockSupported ? 'settings.aiWakeLockInterrupted' : 'settings.aiWakeLockUnsupported') }}
            </small>
            <small class="setting-hint">{{ tr('settings.aiHint') }}</small>
          </section>
          <button type="button" class="setting-action-button browser-settings-button" aria-haspopup="dialog" :aria-expanded="browserDialog.visible" @click="openBrowserDialog">
            <span class="codicon codicon-globe" aria-hidden="true"></span>{{ tr('settings.browserHelper') }}
          </button>
          <section class="setting-row keybinding-card">
            <div class="setting-title-row">
              <span>{{ tr('settings.backend') }}</span>
            </div>
            <label class="setting-row checkbox-row">
              <input v-model="settings.backend.enabled" type="checkbox" />
              <span>{{ tr('settings.backendEnabled') }}</span>
            </label>
            <label class="setting-row">
              <span>{{ tr('settings.backendBaseUrl') }}</span>
              <input v-model="settings.backend.baseUrl" spellcheck="false" :placeholder="defaultBackendSettings.baseUrl" @change="normalizeBackendBaseUrl" />
            </label>
            <small class="setting-hint">{{ tr('settings.backendHint') }}</small>
            <label class="setting-row">
              <span>{{ tr('settings.sshSecurityKey') }}</span>
              <input v-model="settings.ssh.securityKey" type="password" autocomplete="off" spellcheck="false" :placeholder="tr('settings.sshSecurityKeyPlaceholder')" />
            </label>
            <label class="setting-row">
              <span>{{ tr('settings.sshTerminalTheme') }}</span>
              <select v-model="settings.ssh.terminalTheme" @change="applySshTerminalTheme">
                <option v-for="theme in sshTerminalThemeOptions" :key="theme.value" :value="theme.value">{{ tr(theme.labelKey) }}</option>
              </select>
            </label>
            <label class="setting-row">
              <span>{{ tr('settings.sshWhitelistTemplate') }}</span>
              <textarea v-model="settings.ssh.whitelistTemplate" rows="5" spellcheck="false" :placeholder="DEFAULT_SSH_WHITELIST_TEMPLATE"></textarea>
            </label>
            <button type="button" class="setting-action-button" @click="resetSshWhitelistTemplate">{{ tr('settings.resetSshWhitelistTemplate') }}</button>
          </section>
          <section class="setting-row keybinding-card">
            <div class="setting-title-row">
              <span>{{ tr('settings.keybindings') }}</span>
              <button type="button" @click="resetKeybindings">{{ tr('settings.resetKeybindings') }}</button>
            </div>
            <label v-for="item in shortcutItems" :key="item.key" class="shortcut-row">
              <span>{{ tr(item.labelKey) }}</span>
              <input v-model="settings.shortcuts[item.key]" spellcheck="false" @change="updateKeybindings" />
            </label>
            <small class="setting-hint">{{ tr('settings.shortcutHint') }}</small>
          </section>
          <label class="setting-row">
            <span>{{ tr('settings.fontSize') }}</span>
            <input v-model.number="settings.fontSize" type="number" min="10" max="30" step="1" @change="applyEditorOptions" />
          </label>
          <label class="setting-row checkbox-row">
            <input v-model="settings.wordWrap" type="checkbox" @change="applyEditorOptions" />
            <span>{{ tr('settings.wordWrap') }}</span>
          </label>
          <label class="setting-row checkbox-row">
            <input v-model="settings.minimap" type="checkbox" @change="applyEditorOptions" />
            <span>{{ tr('settings.minimap') }}</span>
          </label>
          <label class="setting-row">
            <span>{{ tr('settings.maxMemoryReadMb') }}</span>
            <input v-model.number="maxMemoryReadMb" type="number" min="1" step="1" />
          </label>
          <label class="setting-row">
            <span>{{ tr('settings.maxMemoryWriteMb') }}</span>
            <input v-model.number="maxMemoryWriteMb" type="number" min="1" step="1" />
          </label>
          <section class="setting-row keybinding-card">
            <div class="setting-title-row">
              <span>{{ tr('settings.urlTransfer') }}</span>
              <button type="button" @click="exportSettingsUrl">{{ tr('settings.copyExportUrl') }}</button>
              <button type="button" @click="importSettingsFromPaste">{{ tr('settings.importUrl') }}</button>
            </div>
            <small class="setting-hint">{{ tr('settings.exportUrlHint') }}</small>
          </section>
        </div>
      </section>
      <div class="side-panel-resizer" role="separator" aria-orientation="vertical" :aria-valuenow="sidebarWidth" :aria-valuemin="SIDEBAR_MIN_WIDTH" :aria-valuemax="SIDEBAR_MAX_WIDTH" @pointerdown="startSidebarResize"></div>
    </aside>

    <main class="editor-shell">
      <div class="command-bar">
        <button type="button" class="command-center" :title="tr('commandCenter.title')" :aria-label="tr('commandCenter.title')" @click="openCommandPalette">
          <span class="codicon codicon-search" aria-hidden="true"></span>
          <span class="command-center-label">{{ tr('commandCenter.placeholder') }}</span>
          <span class="command-center-shortcut">{{ settings.shortcuts.commandPalette }}</span>
        </button>
        <button type="button" class="command-icon-button" :title="tr('action.findReferences')" :aria-label="tr('action.findReferences')" :disabled="!activeFile" @click="triggerFindReferences">
          <span class="codicon codicon-references" aria-hidden="true"></span>
        </button>
        <button type="button" class="command-icon-button" :class="{ active: activeFilePreviewVisible }" :title="tr('action.preview')" :aria-label="tr('action.preview')" :disabled="!activeFilePreviewVisible && !canPreviewActiveFile" @click="togglePreview">
          <span class="codicon codicon-open-preview" aria-hidden="true"></span>
        </button>
      </div>
      <div ref="editorTabsHost" class="tabs" role="tablist">
        <button v-for="file in openFileList" :key="file.path" class="tab" :class="{ active: file.path === activePath && !activeDiffPath && !activeSshTerminal }" :title="file.path" role="tab" :aria-selected="file.path === activePath && !activeDiffPath && !activeSshTerminal" @click="activateFile(file.path)" @auxclick.middle="closeFile(file.path)">
          <span class="tab-name">{{ file.name }}</span>
          <span class="dirty-dot">{{ file.dirty ? '•' : '' }}</span>
          <span class="tab-close" :title="tr('action.close')" @click.stop="closeFile(file.path)">×</span>
        </button>
        <button v-for="tab in gitTabs" :key="tab.id" class="tab git-tab" :class="{ active: activeGitTab === tab }" :title="tab.file.path + ' · ' + gitTabVersions(tab)" role="tab" :aria-selected="activeGitTab === tab" @click="activateGitTab(tab)" @auxclick.middle="closeGitTab(tab)" @keydown.delete.prevent="closeGitTab(tab)">
          <span class="codicon" :class="tab.mode === 'snapshot' ? 'codicon-git-commit' : 'codicon-git-compare'" aria-hidden="true"></span>
          <span class="tab-name">{{ tab.file.name }}</span>
          <small>{{ gitTabTargetLabels[tab.mode] ? tr(gitTabTargetLabels[tab.mode]) : tab.revision.slice(0, 7) }}</small>
          <span class="tab-close" :title="tr('action.close')" @click.stop="closeGitTab(tab)">×</span>
        </button>
        <button v-for="terminal in sshTerminalTabs" :key="`ssh:${terminal.configId}`" class="tab ssh-tab" :class="{ active: terminal.configId === activeSshTerminalId }" :title="terminal.title" role="tab" :aria-selected="terminal.configId === activeSshTerminalId" @click="activateSshTerminal(terminal.configId)" @auxclick.middle="closeSshTerminalTab(terminal.configId)">
          <span class="codicon codicon-terminal" aria-hidden="true"></span>
          <span class="tab-name">{{ terminal.title }}</span>
          <span class="dirty-dot">{{ terminal.connected ? '●' : '' }}</span>
          <span class="tab-close" :title="tr('action.close')" @click.stop="closeSshTerminalTab(terminal.configId)">×</span>
        </button>
      </div>

      <section class="editor-stage" :class="{ 'preview-open': previewPaneVisible }">
        <div v-show="!activePath && !activeDiffPath && !activeSshTerminal && !activeGitTab" class="empty-state">
          <h2>{{ tr('empty.title') }}</h2>
          <p>{{ tr('empty.description') }}</p>
          <div class="folder-picker">
            <button type="button" :title="tr('action.openFolder')" @click="openFolder">{{ tr('action.openFolder') }}</button>
            <button type="button" class="folder-history-toggle" :title="tr('action.recentFolders')" :aria-label="tr('action.recentFolders')"
                    :aria-expanded="recentFolderMenu?.area === 'empty'" aria-controls="recent-folder-menu" @click.stop="toggleRecentFolders($event, 'empty')">
              <span class="codicon codicon-chevron-down" aria-hidden="true"></span>
            </button>
          </div>
        </div>
        <div ref="editorHost" class="monaco-host" :class="{ visible: activeTextFile && !activeDiffPath && !activeSshTerminal }" :aria-label="tr('editor.aria')"></div>
        <div v-if="displayedImageFile && !activeSshTerminal" class="image-preview" :aria-label="tr('imagePreview.aria')" @click="focusActivePreviewEditor">
          <img :src="displayedImageFile.objectUrl" :alt="displayedImageFile.name" />
          <div class="image-preview-meta">
            <strong>{{ displayedImageFile.name }}</strong>
            <span>{{ FileUtils.formatFileSize(displayedImageFile.size) }} · {{ displayedImageFile.mimeType || tr('imagePreview.type') }}</span>
          </div>
        </div>
        <div v-if="activeUnsupportedFile && !activeDiffPath && !activeSshTerminal" class="unsupported-preview" :aria-label="tr('unsupportedFile.aria')" @click="focusActivePreviewEditor">
          <span class="codicon codicon-warning" aria-hidden="true"></span>
          <h2>{{ tr('unsupportedFile.title') }}</h2>
          <p>{{ unsupportedFileDescription(activeUnsupportedFile) }}</p>
          <small>{{ activeUnsupportedFile.path }} · {{ FileUtils.formatFileSize(activeUnsupportedFile.size) }}{{ activeUnsupportedFile.mimeType ? ` · ${activeUnsupportedFile.mimeType}` : '' }}</small>
        </div>
        <div v-if="activeDiffUnsupportedFile && !activeSshTerminal" class="unsupported-preview diff-placeholder" :aria-label="tr('diff.aria')" @click="focusActivePreviewEditor">
          <span class="codicon codicon-diff-modified" aria-hidden="true"></span>
          <h2>{{ tr('diff.unsupportedTitle') }}</h2>
          <p>{{ tr('diff.unsupportedDescription') }}</p>
          <small>{{ activeDiffUnsupportedFile.path }} · {{ activeDiffUnsupportedFile.deleted ? tr('changes.deleted') : tr('status.unsaved') }}</small>
        </div>
        <div ref="diffHost" class="monaco-host diff-host" :class="{ visible: activeDiffPath && !activeDiffUnsupportedFile && !activeDiffImageFile && !activeSshTerminal }" :aria-label="tr('diff.aria')"></div>
        <section v-if="activeGitTab" class="git-editor-tab" role="tabpanel" :aria-label="activeGitTab.file.path + ' · ' + gitTabVersions(activeGitTab)">
          <header class="git-editor-header">
            <span class="git-editor-path" :title="activeGitTab.file.path">
              <span class="codicon" :class="getTreeIconClass(activeGitTab.file)" aria-hidden="true"></span>{{ activeGitTab.file.path }}
            </span>
            <span class="git-editor-revisions">{{ gitPreview.versionLabel || gitTabVersions(activeGitTab) }}</span>
          </header>
          <p v-if="gitPreview.loading || gitPreview.error" class="git-message" role="status">{{ gitPreview.error || tr('git.loading') }}</p>
          <p v-else-if="gitPreview.formatNote" class="git-message" role="status">{{ gitPreview.formatNote }}</p>
          <div ref="gitPreviewHost" class="git-editor-host"></div>
        </section>
        <section v-if="activeSshTerminal" class="ssh-terminal" :aria-label="tr('ssh.terminal')">
          <header class="ssh-terminal-header">
            <span>{{ activeSshTerminal.title }}</span>
            <small>{{ tr(activeSshTerminal.connected ? 'ssh.connected' : 'ssh.disconnected') }}</small>
          </header>
          <div v-show="activeSshTerminal.terminal" ref="sshTerminalHost" class="ssh-terminal-host"></div>
          <pre v-if="!activeSshTerminal.terminal" class="ssh-terminal-fallback">{{ activeSshTerminal.output || tr('ssh.noOutput') }}</pre>
        </section>
        <aside v-if="previewPaneVisible" class="preview-pane" :aria-label="tr('preview.aria')">
          <div class="preview-pane-resizer" role="separator" aria-orientation="vertical" :aria-valuenow="previewWidth" :aria-valuemin="PREVIEW_MIN_WIDTH" :aria-valuemax="PREVIEW_MAX_WIDTH" @pointerdown="startPreviewResize"></div>
          <header class="preview-header">
            <span :title="previewPath">{{ tr(previewLabelKey) }} · {{ previewPath }}</span>
            <div class="preview-header-actions">
              <select v-model="previewProvider" class="preview-provider" :title="tr('preview.provider')" :aria-label="tr('preview.provider')" @change="updatePreviewContent({ force: true })">
                <option value="auto">{{ tr('preview.auto') }}{{ activeProvider && previewProvider === 'auto' ? ' · ' + tr('preview.' + activeProvider) : '' }}</option>
                <option v-for="provider in sandboxProviders" :key="provider" :value="provider">{{ tr('preview.' + provider) }}</option>
              </select>
              <button type="button" class="icon-button" :title="tr('preview.refresh')" :aria-label="tr('preview.refresh')" @click="updatePreviewContent({ force: true })">
                <span class="codicon codicon-refresh" aria-hidden="true"></span>
              </button>
              <button type="button" class="icon-button" :title="tr('preview.toggleViewport')" :aria-label="tr('preview.toggleViewport')" :aria-expanded="previewViewportControlsVisible" aria-controls="code-editor-preview-viewport" @click="previewViewportControlsVisible = !previewViewportControlsVisible">
                <span class="codicon codicon-screen-full" aria-hidden="true"></span>
              </button>
              <button type="button" class="icon-button" :disabled="previewCapture.status === 'requesting'" :title="tr(previewCapture.status === 'active' ? 'preview.stopCapture' : 'preview.startCapture')" :aria-label="tr(previewCapture.status === 'active' ? 'preview.stopCapture' : 'preview.startCapture')" @click="togglePreviewCapture">
                <span :class="['codicon', previewCapture.status === 'active' ? 'codicon-debug-stop' : 'codicon-device-camera']" aria-hidden="true"></span>
              </button>
              <a v-if="previewPageUrl" class="icon-button preview-external-link" :href="previewPageUrl" target="_blank" rel="noopener noreferrer" :title="tr('preview.openNewTab')" :aria-label="tr('preview.openNewTab')">
                <span class="codicon codicon-link-external" aria-hidden="true"></span>
              </a>
              <button type="button" class="icon-button" :title="tr('action.close')" :aria-label="tr('action.close')" @click="closePreview()">
                <span class="codicon codicon-close" aria-hidden="true"></span>
              </button>
            </div>
          </header>
          <form v-show="previewViewportControlsVisible" id="code-editor-preview-viewport" class="preview-viewport-controls" :aria-label="tr('preview.viewport')" @submit.prevent="applyPreviewViewport()">
            <select :value="previewViewportPreset" :aria-label="tr('preview.viewportPreset')" @change="selectPreviewViewport($event.target.value)">
              <option value="container">{{ tr('preview.followContainer') }}</option>
              <option value="390x844">390 × 844</option>
              <option value="768x1024">768 × 1024</option>
              <option value="1440x900">1440 × 900</option>
              <option value="custom" disabled>{{ tr('preview.customViewport') }}</option>
            </select>
            <input v-model.number="previewViewportWidth" type="number" min="1" :max="PREVIEW_VIEWPORT_MAX_SIZE" step="1" required :aria-label="tr('preview.viewportWidth')" />
            <span aria-hidden="true">×</span>
            <input v-model.number="previewViewportHeight" type="number" min="1" :max="PREVIEW_VIEWPORT_MAX_SIZE" step="1" required :aria-label="tr('preview.viewportHeight')" />
            <button type="submit" :title="tr('preview.applyViewport')" :aria-label="tr('preview.applyViewport')"><span class="codicon codicon-check" aria-hidden="true"></span></button>
            <output :title="tr('preview.fitScale')">{{ Math.round(previewDisplay.scale * 100) }}%</output>
          </form>
          <div ref="previewViewportHost" class="preview-viewport-host">
            <iframe ref="previewFrame" class="preview-frame" :sandbox="PREVIEW_FRAME_SANDBOX"></iframe>
          </div>
        </aside>
      </section>

      <footer class="status-bar">
        <div class="status-left-group">
          <span id="status-left">{{ status.left }}</span>
          <button id="save-file" :disabled="!activeFile?.dirty || activeSshTerminal" @click="saveActiveFile">{{ tr('status.saveButton', { shortcut: settings.shortcuts.save }) }}</button>
        </div>
        <div class="status-right-group">
          <span id="status-right">{{ status.right }}</span>
          <select v-model="activeLanguage" :disabled="!activeTextFile || activeFile.deleted || activeSshTerminal" :aria-label="tr('status.language')" @change="changeActiveLanguage">
            <option v-for="language in languageOptions" :key="language.id" :value="language.id">{{ language.labelKey ? tr(language.labelKey) : language.label }}</option>
          </select>
        </div>
      </footer>
    </main>

    <div v-if="recentFolderMenu?.entries" id="recent-folder-menu" ref="recentFolderMenuElement" class="context-menu recent-folder-menu"
         role="group" tabindex="-1" :aria-label="tr('action.recentFolders')" :style="{ left: recentFolderMenu.x + 'px', top: recentFolderMenu.y + 'px' }"
         @click.stop @keydown.esc.stop.prevent="closeRecentFolders" @focusout="onRecentFoldersFocusOut">
      <small v-if="!recentFolderMenu.entries.length">{{ tr('workspace.noRecentFolders') }}</small>
      <div v-for="entry in recentFolderMenu.entries" :key="entry.id" class="recent-folder-row">
        <button type="button" class="recent-folder-name" :title="entry.name" @click="openRecentWorkspace(entry)">{{ entry.name }}</button>
        <button type="button" class="recent-folder-remove" :title="tr('action.forgetFolder', {name: entry.name})"
                :aria-label="tr('action.forgetFolder', {name: entry.name})" @click="forgetRecentWorkspace(entry.id)">
          <span class="codicon codicon-trash" aria-hidden="true"></span>
        </button>
      </div>
    </div>

    <div v-show="contextMenu.visible" class="context-menu visible" role="menu" :aria-label="tr('menu.fileTree')" :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }" @click.stop>
      <button type="button" role="menuitem" @click="runContextAction('new-file')">{{ tr('action.newFile') }}</button>
      <button type="button" role="menuitem" @click="runContextAction('new-folder')">{{ tr('action.newFolder') }}</button>
      <div class="context-separator" aria-hidden="true"></div>
      <button type="button" role="menuitem" :disabled="!contextMenu.node" @click="runContextAction('save-as')">{{ tr('action.saveAs') }}</button>
      <button type="button" role="menuitem" :disabled="!canRunPersistentNodeAction(contextMenu.node, 'rename')" @click="runContextAction('rename')">{{ tr('action.rename') }}</button>
      <button type="button" role="menuitem" :disabled="!canRunPersistentNodeAction(contextMenu.node, 'move')" @click="runContextAction('move')">{{ tr('action.move') }}</button>
      <button type="button" role="menuitem" :disabled="!canRunPersistentNodeAction(contextMenu.node, 'copy')" @click="runContextAction('copy')">{{ tr('action.copy') }}</button>
      <div class="context-separator" aria-hidden="true"></div>
      <button type="button" role="menuitem" class="danger" :disabled="!contextMenu.node" @click="runContextAction('delete')">{{ tr('action.delete') }}</button>
      <div class="context-separator" aria-hidden="true"></div>
      <button type="button" role="menuitem" @click="runContextAction('refresh')">{{ tr('action.refreshTree') }}</button>
    </div>

    <div v-show="changesContextMenu.visible" class="context-menu visible" role="menu" :aria-label="tr('menu.changes')" :style="{ left: `${changesContextMenu.x}px`, top: `${changesContextMenu.y}px` }" @click.stop>
      <button type="button" role="menuitem" @click="runChangesContextAction('open-diff')">{{ tr('changes.openDiff') }}</button>
      <div class="context-separator" aria-hidden="true"></div>
      <button type="button" role="menuitem" class="danger" @click="runChangesContextAction('revert')">{{ tr('action.revert') }}</button>
    </div>

    <div v-if="gitFileMenu" ref="gitMenuElement" class="context-menu" role="menu" :aria-label="tr(gitFileMenu.group ? 'git.changeActions' : 'git.fileActions')"
         :style="{ left: gitFileMenu.x + 'px', top: gitFileMenu.y + 'px' }" @keydown="onGitMenuKeydown" @click.stop>
      <template v-if="gitFileMenu.group">
        <button v-if="gitFileMenu.paths.length === 1" type="button" role="menuitem" :disabled="!editor" @click="runGitChangeAction('view')">{{ tr('git.viewChange') }}</button>
        <button v-if="gitFileMenu.workspaceFile" type="button" role="menuitem" :disabled="!editor" @click="runGitChangeAction('open')">{{ tr('git.openWorkspaceFile') }}</button>
        <button type="button" role="menuitem" @click="runGitChangeAction('copy')">{{ tr('git.copyPaths') }}</button>
        <div class="context-separator" aria-hidden="true"></div>
        <button type="button" role="menuitem" :disabled="!canWriteGit" @click="runGitChangeAction(gitFileMenu.group.operation)">
          {{ tr(gitFileMenu.group.mode === 'staged' ? 'git.unstageSelected' : 'git.stageSelected') }}
        </button>
        <template v-if="gitFileMenu.canDiscard">
          <div class="context-separator" aria-hidden="true"></div>
          <button type="button" role="menuitem" class="danger" :disabled="!canWriteGit" @click="runGitChangeAction('discard')">{{ tr('git.discard') }}</button>
        </template>
      </template>
      <template v-else>
        <button type="button" role="menuitem" @click="openGitFile(gitFileMenu.file, 'snapshot')">{{ tr('git.openVersion') }}</button>
        <button type="button" role="menuitem" @click="openGitFile(gitFileMenu.file, 'disk')">{{ tr('git.disk') }}</button>
        <button v-if="gitPanel?.disk === fileSession?.fileSystem" type="button" role="menuitem" @click="openGitFile(gitFileMenu.file, 'draft')">{{ tr('git.draft') }}</button>
      </template>
    </div>
    <div v-if="dialogState.visible" class="editor-dialog-backdrop" role="presentation" @click.self="dialogState.closeOnBackdrop && cancelDialog()">
      <form class="editor-dialog" role="dialog" aria-modal="true" aria-labelledby="editor-dialog-title" @submit.prevent="confirmDialog" @keydown.esc.prevent.stop="cancelDialog" @click.stop>
        <div class="editor-dialog-header">
          <span class="codicon" :class="dialogIconClass" aria-hidden="true"></span>
          <h2 id="editor-dialog-title">{{ dialogState.title }}</h2>
        </div>
        <p class="editor-dialog-message">{{ dialogState.message }}</p>
        <label v-if="isPromptDialogMode(dialogState.mode)" class="editor-dialog-input-row">
          <span>{{ dialogState.inputLabel }}</span>
          <input ref="dialogInput" v-model="dialogState.value" type="text" :placeholder="dialogState.placeholder" autocomplete="off" spellcheck="false" />
        </label>
        <label v-if="isSelectDialogMode(dialogState.mode)" class="editor-dialog-input-row">
          <span>{{ dialogState.inputLabel }}</span>
          <select ref="dialogSelect" v-model="dialogState.value">
            <option v-for="option in dialogState.selectOptions" :key="option.value" :value="option.value">{{ option.label }}</option>
          </select>
        </label>
        <label v-if="dialogState.optionLabel" class="editor-dialog-option" :class="{ disabled: dialogState.optionDisabled }">
          <input ref="dialogOptionInput" v-model="dialogState.optionChecked" type="checkbox" :disabled="dialogState.optionDisabled" />
          <span class="editor-dialog-option-copy">
            <strong>{{ dialogState.optionLabel }}</strong>
            <small v-if="dialogState.optionHint">{{ dialogState.optionHint }}</small>
          </span>
        </label>
        <div class="editor-dialog-actions">
          <button v-if="dialogState.mode !== 'alert'" type="button" @click="cancelDialog">{{ dialogState.cancelLabel }}</button>
          <button ref="dialogPrimaryButton" type="submit" class="primary" :class="{ danger: dialogState.tone === 'danger' }">{{ dialogState.confirmLabel }}</button>
        </div>
      </form>
    </div>

    <div v-if="browserDialog.visible" class="editor-dialog-backdrop" role="presentation" @click.self="closeBrowserDialog">
      <section ref="browserDialogElement" class="editor-dialog connection-dialog browser-assistant-dialog" role="dialog" aria-modal="true" aria-labelledby="browser-assistant-title" tabindex="-1" @keydown.esc.prevent.stop="closeBrowserDialog" @keydown.tab="trapConnectionDialogFocus">
        <div class="editor-dialog-header">
          <span class="codicon codicon-globe" aria-hidden="true"></span>
          <h2 id="browser-assistant-title">{{ tr('settings.browserHelper') }}</h2>
          <button type="button" class="icon-button" :aria-label="tr('action.close')" @click="closeBrowserDialog">×</button>
        </div>
        <div class="connection-content">
          <div class="setting-title-row">
            <span role="status">{{ browserStatusText }}</span>
            <button type="button" @click="browserConnection || browserConnecting ? disconnectExtension() : connectBrowserExtension()">
              {{ tr(browserConnection ? 'settings.browserDisconnect' : browserConnecting ? 'dialog.cancel' : 'settings.browserConnectAction') }}
            </button>
          </div>
          <p>{{ tr('settings.browserAccess') }}</p>
          <p v-if="browserDialog.error" role="alert" class="local-warning">{{ browserDialog.error }}</p>
          <template v-if="!browserConnection && browserExtensionUrl">
            <p>{{ tr('settings.browserConnect') }}</p>
            <a class="setting-action-button browser-extension-download" :href="browserExtensionUrl" download>
              <span class="codicon codicon-cloud-download" aria-hidden="true"></span>{{ tr('settings.browserDownload') }}
            </a>
            <p class="setting-hint">{{ tr('settings.browserInstall') }}</p>
          </template>
          <template v-else-if="browserConnection">
            <p v-if="browserExtensionUrl" class="setting-hint">{{ tr('settings.browserConnectedHint') }}</p>
            <div class="setting-title-row">
              <h3 id="browser-tabs-heading">{{ tr('settings.browserTabs', { count: browserDialog.tabs.length }) }}</h3>
              <button type="button" :disabled="browserDialog.loading" @click="refreshBrowserTabs">{{ tr('settings.browserRefresh') }}</button>
            </div>
            <ul v-if="browserDialog.tabs.length" class="browser-tab-list" aria-labelledby="browser-tabs-heading" :aria-busy="browserDialog.loading">
              <li v-for="tab in browserDialog.tabs" :key="tab.tab_id">
                <button type="button" class="browser-tab" @click="viewBrowserTab(tab.tab_id)">
                  <span class="codicon codicon-globe" aria-hidden="true"></span>
                  <span><strong>{{ tab.title || tab.url }}</strong><small>{{ tab.url }}</small></span>
                  <span class="codicon codicon-link-external" aria-hidden="true"></span>
                </button>
              </li>
            </ul>
            <p v-else-if="!browserDialog.error" class="setting-hint" role="status">{{ tr(browserDialog.loading ? 'settings.browserLoading' : 'settings.browserNoTabs') }}</p>
          </template>
        </div>
      </section>
    </div>

    <div v-if="localDialog.visible" class="editor-dialog-backdrop" role="presentation" @click.self="closeLocalDialog">
      <section ref="localDialogElement" class="editor-dialog connection-dialog local-executor-dialog" role="dialog" aria-modal="true" aria-labelledby="local-executor-title" tabindex="-1" @keydown.esc.prevent.stop="closeLocalDialog" @keydown.tab="trapConnectionDialogFocus">
        <div class="editor-dialog-header">
          <span class="codicon codicon-device-desktop" aria-hidden="true"></span>
          <h2 id="local-executor-title">{{ tr('local.title') }}</h2>
          <button type="button" class="icon-button" :aria-label="tr('action.close')" @click="closeLocalDialog">×</button>
        </div>
        <div class="connection-content local-executor-content">
          <p>{{ tr('local.intro') }}</p>
          <p>{{ tr('local.consoleHint') }}</p>
          <template v-if="!localExecutor.state.connected">
            <label>{{ tr('local.platform') }}
              <select v-model="localDialog.platform"><option value="unix">macOS / Linux</option><option value="windows">Windows</option><option value="android">Android</option></select>
            </label>
            <label v-if="localDialog.platform === 'windows'">{{ tr('local.startupTerminal') }}
              <select v-model="localDialog.terminal"><option value="powershell">PowerShell</option><option value="cmd">CMD</option></select>
            </label>
            <label>{{ tr('local.listenAddress') }}<input v-model="localDialog.listenAddress" type="text" autocomplete="off" spellcheck="false" placeholder="127.0.0.1" /></label>
            <label>{{ tr('local.port') }}<input v-model.number="localDialog.port" type="number" min="0" max="65535" step="1" /></label>
            <label>{{ tr('local.token') }}<input v-model="localDialog.token" type="password" autocomplete="off" spellcheck="false" :placeholder="tr('local.tokenPlaceholder')" /></label>
            <p>{{ tr('local.networkHint') }}</p>
            <label>{{ tr('local.startup') }}<textarea :value="localStartup.command" readonly rows="5" spellcheck="false" /></label>
            <button type="button" :disabled="!localStartup.command || !!localStartup.error" @click="copyLocalStartup">{{ tr('local.copy') }}</button>
            <p v-if="localDialog.copied" role="status">{{ tr('local.copied') }}</p>
            <p v-if="localStartup.error" role="alert">{{ localStartup.error }}</p>
            <p>{{ tr(localDialog.platform === 'android' ? 'local.androidHint' : 'local.pythonHint') }}</p>
            <form @submit.prevent="connectLocalExecutor">
              <label>{{ tr('local.connection') }}<textarea v-model="localDialog.connection" rows="3" autocomplete="off" spellcheck="false" :placeholder="tr('local.connectionPlaceholder')" /></label>
              <button type="submit" :disabled="localExecutor.state.connecting || !localDialog.connection.trim()">{{ tr(localExecutor.state.connecting ? 'local.connecting' : 'local.connect') }}</button>
            </form>
          </template>
          <template v-else>
            <div class="workspace-card">
              <strong>{{ localExecutor.state.url }}</strong>
              <small>{{ localExecutor.state.info.platform }} · {{ localExecutor.state.info.runtime }} · {{ localExecutor.state.info.shell }}</small>
              <small>{{ tr('local.defaultDirectory') }}: {{ localExecutor.state.info.default_cwd }}</small>
            </div>
            <label>{{ tr('local.executionShell') }}
              <select v-model="localExecutor.state.shell"><option v-for="shell in (localExecutor.state.info.shells || [localExecutor.state.info.shell])" :key="shell" :value="shell">{{ shell }}</option></select>
            </label>
            <h3>{{ tr('local.connectionApproval') }}</h3>
            <label class="local-check"><input v-model="localAutoApprove" type="checkbox" aria-describedby="local-auto-approve-hint" />{{ tr('commandApproval.autoApprove') }}</label>
            <p id="local-auto-approve-hint">{{ tr('local.autoApproveHint') }}</p>
            <label class="local-check"><input v-model="localAutoReview" type="checkbox" aria-describedby="local-auto-review-hint" />{{ tr('commandApproval.autoReview') }}</label>
            <p id="local-auto-review-hint">{{ tr('commandApproval.autoReviewHint') }}</p>
            <label>{{ tr('local.whitelistTemplate') }}
              <select v-model="localDialog.template" :disabled="localExecutor.state.autoApprove || localExecutor.state.autoReview">
                <option v-for="(_, name) in COMMAND_WHITELIST_TEMPLATES" :key="name" :value="name">{{ tr(`local.template.${name}`) }}</option>
              </select>
            </label>
            <div class="local-whitelist-field">
              <div class="setting-title-row"><label for="local-command-whitelist">{{ tr('ssh.whitelist') }}</label><button type="button" :disabled="localExecutor.state.autoApprove || localExecutor.state.autoReview || !localExecutor.state.reachable" @click="applyLocalWhitelistTemplate">{{ tr('ssh.applyWhitelistTemplate') }}</button></div>
              <textarea id="local-command-whitelist" v-model="localWhitelistText" :disabled="localExecutor.state.autoApprove || localExecutor.state.autoReview" rows="3" spellcheck="false" :placeholder="tr('ssh.whitelistPlaceholder')" />
            </div>
            <p v-if="!localExecutor.state.autoApprove && !localExecutor.state.autoReview">{{ tr('local.templateHint') }}</p>
            <p v-if="!localExecutor.state.autoApprove && !localExecutor.state.autoReview">{{ tr('local.approvalHint') }}</p>
            <section v-if="localActiveTasks.length" class="local-tasks" :aria-label="tr('local.tasks')">
              <h3>{{ tr('local.tasks') }}</h3>
              <article v-for="task in localActiveTasks" :key="task.id" class="local-task">
                <div class="local-task-header">
                  <div class="local-task-summary">
                    <code class="local-task-id">{{ task.id }}</code>
                    <p class="local-task-reason">{{ task.reason || '—' }}</p>
                    <small>{{ tr(`local.lifecycle.${task.lifecycle}`) }}<template v-if="task.exit_code !== null"> · {{ tr('local.rootExitCode') }}: {{ task.exit_code }}</template></small>
                  </div>
                  <span class="local-task-status" :class="`local-task-status-${task.status}`">{{ tr(`local.taskStatus.${task.status}`) }}</span>
                  <div class="local-task-actions">
                    <button type="button" :disabled="!localExecutor.state.reachable || isLocalTaskFinished(task) || task.status === 'submitting' || task.status === 'cancelling' || localTaskUi[task.id]?.stopping" @click="stopLocalTask(task)">{{ tr(localTaskUi[task.id]?.stopping || task.status === 'cancelling' ? 'local.taskStopping' : 'local.taskStop') }}</button>
                    <button type="button" :aria-expanded="!!localTaskUi[task.id]?.expanded" :aria-controls="`local-task-details-${task.id}`" @click="toggleLocalTask(task.id)">{{ tr(localTaskUi[task.id]?.expanded ? 'local.taskCollapse' : 'local.taskExpand') }}</button>
                  </div>
                </div>
                <p v-if="localTaskUi[task.id]?.error" role="alert" class="local-warning">{{ localTaskUi[task.id].error }}</p>
                <div v-if="localTaskUi[task.id]?.expanded" :id="`local-task-details-${task.id}`" class="local-task-details">
                  <h4>{{ tr('local.taskInput') }}</h4>
                  <pre class="local-command">{{ task.command }}</pre>
                  <h4>{{ tr('local.taskOutput') }}</h4>
                  <pre class="local-output">{{ task.output || tr('local.taskNoOutput') }}</pre>
                  <p v-if="task.truncated || task.output_lost" class="local-warning">{{ tr('local.taskTruncated') }}</p>
                  <p v-if="task.error" class="local-warning">{{ task.error }}</p>
                </div>
              </article>
            </section>
            <button type="button" @click="localExecutor.disconnect()">{{ tr('local.disconnect') }}</button>
            <p>{{ tr('local.disconnectHint') }}</p>
          </template>
          <p v-if="localExecutor.state.error" role="alert" class="local-warning">{{ localExecutor.state.error }}</p>
        </div>
      </section>
    </div>

    <div v-if="sshDialog.visible" class="editor-dialog-backdrop" role="presentation" @click.self="closeSshDialog">
      <form class="editor-dialog ssh-dialog" role="dialog" aria-modal="true" aria-labelledby="ssh-dialog-title" @submit.prevent="saveSshDialog" @keydown.esc.prevent.stop="closeSshDialog" @click.stop>
        <div class="editor-dialog-header">
          <span class="codicon codicon-terminal" aria-hidden="true"></span>
          <h2 id="ssh-dialog-title">{{ sshDialog.mode === 'edit' ? tr('ssh.editTitle') : tr('ssh.addTitle') }}</h2>
        </div>
        <label class="setting-row">
          <span>{{ tr('ssh.name') }}</span>
          <input v-model="sshDialog.draft.name" required autocomplete="off" spellcheck="false" />
        </label>
        <div class="ssh-dialog-grid">
          <label class="setting-row">
            <span>{{ tr('ssh.host') }}</span>
            <input v-model="sshDialog.draft.host" required autocomplete="off" spellcheck="false" />
          </label>
          <label class="setting-row">
            <span>{{ tr('ssh.port') }}</span>
            <input v-model.number="sshDialog.draft.port" type="number" min="1" max="65535" required />
          </label>
        </div>
        <label class="setting-row">
          <span>{{ tr('ssh.username') }}</span>
          <input v-model="sshDialog.draft.username" required autocomplete="off" spellcheck="false" />
        </label>
        <label class="setting-row">
          <span>{{ tr('ssh.authType') }}</span>
          <select v-model="sshDialog.draft.authType">
            <option value="password">{{ tr('ssh.authPassword') }}</option>
            <option value="privateKey">{{ tr('ssh.authPrivateKey') }}</option>
          </select>
        </label>
        <label v-if="sshDialog.draft.authType === 'password'" class="setting-row">
          <span>{{ tr('ssh.password') }}</span>
          <input v-model="sshDialog.draft.password" type="password" autocomplete="off" />
        </label>
        <template v-else>
          <label class="setting-row">
            <span>{{ tr('ssh.privateKey') }}</span>
            <textarea v-model="sshDialog.draft.privateKey" rows="5" spellcheck="false"></textarea>
          </label>
          <label class="setting-row">
            <span>{{ tr('ssh.passphrase') }}</span>
            <input v-model="sshDialog.draft.passphrase" type="password" autocomplete="off" />
          </label>
        </template>
        <label class="setting-row checkbox-row">
          <input v-model="sshDialog.draft.exposeToAi" type="checkbox" />
          <span>{{ tr('ssh.exposeToAi') }}</span>
        </label>
        <label class="setting-row checkbox-row">
          <input v-model="sshDialog.draft.autoApprove" type="checkbox" aria-describedby="ssh-auto-approve-hint" @change="sshDialog.draft.autoApprove && (sshDialog.draft.autoReview = false)" />
          <span>{{ tr('commandApproval.autoApprove') }}</span>
        </label>
        <small id="ssh-auto-approve-hint" class="setting-hint">{{ tr('ssh.autoApproveHint') }}</small>
        <label class="setting-row checkbox-row">
          <input v-model="sshDialog.draft.autoReview" type="checkbox" aria-describedby="ssh-auto-review-hint" @change="sshDialog.draft.autoReview && (sshDialog.draft.autoApprove = false)" />
          <span>{{ tr('commandApproval.autoReview') }}</span>
        </label>
        <small id="ssh-auto-review-hint" class="setting-hint">{{ tr('commandApproval.autoReviewHint') }}</small>
        <label class="setting-row">
          <span class="setting-title-row">
            <span>{{ tr('ssh.whitelist') }}</span>
            <button type="button" :disabled="sshDialog.draft.autoApprove || sshDialog.draft.autoReview" @click="applySshWhitelistTemplateToDialog">{{ tr('ssh.applyWhitelistTemplate') }}</button>
          </span>
          <textarea v-model="sshDialog.draft.whitelistText" :disabled="sshDialog.draft.autoApprove || sshDialog.draft.autoReview" rows="3" spellcheck="false" :placeholder="tr('ssh.whitelistPlaceholder')"></textarea>
        </label>
        <small class="setting-hint">{{ tr('ssh.aiHint') }}</small>
        <div class="editor-dialog-actions">
          <button type="button" @click="closeSshDialog">{{ tr('dialog.cancel') }}</button>
          <button type="submit" class="primary">{{ tr('dialog.ok') }}</button>
        </div>
      </form>
    </div>

    <div v-if="sftpDialog.visible" class="editor-dialog-backdrop" role="presentation" @click.self="closeSftpDialog">
      <form class="editor-dialog sftp-dialog" role="dialog" aria-modal="true" aria-labelledby="sftp-dialog-title" @submit.prevent="submitSftpDialog" @keydown.esc.prevent.stop="closeSftpDialog" @click.stop>
        <div class="editor-dialog-header">
          <span class="codicon" :class="sftpDialog.mode === 'upload' ? 'codicon-cloud-upload' : 'codicon-cloud-download'" aria-hidden="true"></span>
          <h2 id="sftp-dialog-title">{{ tr(sftpDialog.mode === 'upload' ? 'sftp.uploadTitle' : 'sftp.downloadTitle') }}</h2>
        </div>
        <p class="editor-dialog-message">{{ tr('sftp.dialogHint', { name: sftpDialog.connectionName }) }}</p>
        <label class="setting-row">
          <span>{{ tr('sftp.localPath') }}</span>
          <input v-model="sftpDialog.localPath" required autocomplete="off" spellcheck="false" :placeholder="tr('sftp.localPathPlaceholder')" />
        </label>
        <label class="setting-row">
          <span>{{ tr('sftp.remotePath') }}</span>
          <input v-model="sftpDialog.remotePath" required autocomplete="off" spellcheck="false" placeholder="/tmp/file.bin" />
        </label>
        <label v-if="sftpDialog.mode === 'upload'" class="setting-row checkbox-row">
          <input v-model="sftpDialog.useUnsaved" type="checkbox" />
          <span>{{ tr('sftp.useUnsaved') }}</span>
        </label>
        <div class="editor-dialog-actions">
          <button type="button" @click="closeSftpDialog">{{ tr('dialog.cancel') }}</button>
          <button type="submit" class="primary">{{ tr(sftpDialog.mode === 'upload' ? 'sftp.upload' : 'sftp.download') }}</button>
        </div>
      </form>
    </div>
  </div>
</template>

<script setup>
import { computed, defineComponent, h, markRaw, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowReactive, shallowRef, watch } from "vue";
import { AiSessionWriter, EditorDatabase } from "@/shared/editor-database.js";
import { createLocalExecutorSession } from "@/shared/local-executor/session.js";
import { COMMAND_WHITELIST_TEMPLATES } from "@/shared/command-presets.js";
import { normalizeCommandWhitelist, normalizeMainCommands, normalizeCommandApprovalSettings, getCommandApprovalReason } from "@/shared/command-whitelist.js";
import { reviewAiCommand } from "@/shared/ai-command-review.js";
import { createAiClient, getResponseText } from "@/shared/ai/client.js";
import { makeOptionalToolParametersNullable, normalizeToolArguments } from "@/shared/ai/tool-parameters.js";
import aiJavaScriptReference from "@/shared/ai/javascript-reference.md?raw";
import { normalizeLocalCommand, isLocalTaskFinished, buildLocalStartupCommand, normalizeExecutorListenAddress, normalizeLocalExecutorSettings, normalizeExecutorToken, buildLocalConnectionDraft } from "@/shared/local-executor/client.js";
import { runAiNodeWorker } from "@/shared/ai-node-worker.js";
import { runFilterScript } from "@/shared/filter-script-worker.js";
import {
  FileUtils,
  getMimeType,
  getParentFilePath,
  isPathUnder,
  joinFilePath,
  normalizeFilePath,
} from "@/shared/file-utils.js";
import { MarkdownUtils } from "@/shared/markdown-utils.js";
import { CommonUtils } from "@/shared/common-utils.js";
import { browserAvailable, browserDefinitions, runBrowserTool, showBrowserPage } from "@/shared/browser/index.js";
import { connectExtension, disconnectExtension } from "@/shared/browser/connection.js";
import { createPreviewSession, splitPreviewPath, PREVIEW_FRAME_SANDBOX, PREVIEW_VIEWPORT_MAX_SIZE } from "@/shared/preview/index.js";
import { sandboxProviders } from "@/shared/preview/sandbox.js";
import { createPreviewWindow } from "@/shared/preview/window.js";
import { NetworkLimit } from "@/shared/network-limit.js";
import { enableEditorPwa } from "@/shared/pwa-install.js";
import { downloadDirectory, downloadFile } from "@/shared/file-downloader.js";
import { RequestProxy } from "@/shared/request-proxy.js";
import { createGitTransport, gitCredentialHost, gitHttpsUrl } from "@/shared/git-remote.js";
import { AiCredentialStore } from "@/shared/ai-credential-store.js";
import { currentLocale, setLocale, t, translateErrorMessage } from "@/i18n/index.js";
import { codeEditorMessages } from "@/i18n/messages/code-editor.js";
import {
  createFileSystem,
  FileConflictError,
  FileOperationPolicy,
  FileSession,
  FileTooLargeError,
} from "@/shared/file-system/index.js";

const gitPanel = shallowRef(null);
const gitCredentialsSection = ref(null);
const gitAuthorNameInput = ref(null);
const gitAuthorEmailInput = ref(null);
const gitAuthorInvalidField = ref("");
const gitTabs = shallowReactive([]);
const activeGitTab = shallowRef(null);
const gitFileMenu = shallowRef(null);
const gitSelections = reactive({
  staged: { paths: new Set(), anchor: "" },
  worktree: { paths: new Set(), anchor: "" },
});
const gitMenuElement = ref(null);
const recentFolderMenu = shallowRef(null);
const recentFolderMenuElement = ref(null);
const gitPreviewHost = ref(null);
const editorTabsHost = ref(null);
const gitPreview = reactive({ loading: false, error: "", versionLabel: "", formatNote: "" });
const gitTabTargetLabels = { worktree: "git.workingTree", disk: "git.diskLabel", draft: "git.draftLabel" };
const gitChangeLetters = { added: "A", modified: "M", deleted: "D", untracked: "U" };
const gitChangeGroups = [
  { mode: "staged", files: "staged", open: "stagedOpen", label: "git.staged", empty: "git.noStaged", action: "git.unstage", operation: "unstage", icon: "codicon-remove" },
  { mode: "worktree", files: "changes", open: "worktreeOpen", label: "git.unstaged", empty: "git.clean", action: "git.stage", operation: "stage", icon: "codicon-add" },
];
let gitScanController;
let gitRescanTimer;
let gitLogSerial = 0;
let gitPreviewEditor;
const STORAGE_KEY = "browser-code-editor-settings";
const CODE_EDITOR_WEB_PATH = "/codeEditor";
const CODE_EDITOR_PWA_PATH = "/codeEditor/pwa/";
const SETTINGS_URL_PARAM = "settings";
const MEBIBYTE = 1024 * 1024;
const DEFAULT_MAX_MEMORY_READ_BYTES = 50 * MEBIBYTE;
const DEFAULT_MAX_MEMORY_WRITE_BYTES = 50 * MEBIBYTE;
const SSH_WEBSOCKET_PATH = "/api/ssh/ws";
const SFTP_UPLOAD_PATH = "/api/ssh/sftp/upload";
const SFTP_DOWNLOAD_PATH = "/api/ssh/sftp/download";
const MONACO_BASE_URL = `${import.meta.env.BASE_URL}vendor/monaco/0.55.1/vs`;
const LEGACY_AI_COMPLETE_SHORTCUT = "Ctrl+Shift+Enter";
const LEGACY_FOLD_ALL_SHORTCUT = "Ctrl+K Ctrl+0";
const LEGACY_UNFOLD_ALL_SHORTCUT = "Ctrl+K Ctrl+J";
const vscodeShortcuts = { save: "Ctrl+S", format: "Shift+Alt+F", commandPalette: "Ctrl+P", search: "Ctrl+Shift+F", findReferences: "Shift+F12", preview: "Ctrl+Shift+V", toggleSidebar: "Ctrl+B", fold: "Ctrl+Shift+[", unfold: "Ctrl+Shift+]", foldAll: "Ctrl+Alt+[", unfoldAll: "Ctrl+Alt+]", aiComplete: "Ctrl+Alt+Enter" };
const defaultAiSettings = { apiKey: "", baseUrl: "https://api.openai.com/v1", npmRegistryUrl: "", completionModel: "gpt-5.4-mini", imageModel: "gpt-image-1", reviewModel: "", agentModels: "gpt-5.5,gpt-5.4-mini", globalPrompt: "", reasoningEffort: "default", autoSaveSessions: false, keepScreenAwake: false };
const defaultBackendSettings = { enabled: false, baseUrl: getCurrentBackendBaseUrl() };
const DEFAULT_SSH_WHITELIST_TEMPLATE = COMMAND_WHITELIST_TEMPLATES.sh;
const defaultSshSettings = { securityKey: "", terminalTheme: "dark", whitelistTemplate: DEFAULT_SSH_WHITELIST_TEMPLATE, connections: [] };
const SIDEBAR_MIN_WIDTH = 180;
const SIDEBAR_MAX_WIDTH = 640;
const DEFAULT_SIDEBAR_WIDTH = 300;
const PREVIEW_MIN_WIDTH = 280;
const PREVIEW_MAX_WIDTH = 900;
const DEFAULT_PREVIEW_WIDTH = 480;
const AI_MESSAGES_SCROLL_TOLERANCE_PX = 2;
const AI_MESSAGES_INITIAL_COUNT = 50;
const AI_MESSAGES_PAGE_SIZE = 30;
const AI_STREAM_RENDER_INTERVAL_MS = 50;
const AI_STREAM_SAVE_INTERVAL_MS = 2000;
const defaultSettings = { theme: "vs-dark", locale: "zh-CN", fontSize: 14, wordWrap: false, minimap: true, maxMemoryReadBytes: DEFAULT_MAX_MEMORY_READ_BYTES, maxMemoryWriteBytes: DEFAULT_MAX_MEMORY_WRITE_BYTES, shortcuts: { ...vscodeShortcuts }, git: { name: "", email: "", credentials: [] }, ai: { ...defaultAiSettings }, backend: { ...defaultBackendSettings }, ssh: { ...defaultSshSettings }, localExecutor: normalizeLocalExecutorSettings() };

const AI_COMPLETION_MANUAL_PREFIX_CHARS = 500;
const AI_COMPLETION_MANUAL_SUFFIX_CHARS = 500;
const AI_COMPLETION_MANUAL_MAX_OUTPUT_TOKENS = 512;
const AI_IMAGE_MAX_FILE_SIZE = 20 * 1024 * 1024;
const AI_IMAGE_MASK_MAX_FILE_SIZE = 4 * 1024 * 1024;
const AI_IMAGE_OUTPUT_MAX_FILE_SIZE = 25 * 1024 * 1024;
const AI_ATTACHMENT_MAX_COUNT = 10;
const AI_TEXT_ATTACHMENT_MAX_FILE_SIZE = 2 * 1024 * 1024;
const AI_ATTACHMENT_MAX_TOTAL_SIZE = 50 * 1024 * 1024;
const AI_ATTACHMENT_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const AI_AGENTS_FILE_NAME = "AGENTS.md";
const AI_AGENTS_MAX_CHARS = 30000;
const AI_GLOBAL_PROMPT_MAX_CHARS = 10000;
const AI_TOOL_OUTPUT_MIN_CHARS = 1000;
const AI_TOOL_OUTPUT_DEFAULT_MAX_CHARS = 5000;
const AI_TOOL_OUTPUT_HARD_MAX_CHARS = 20000;
const AI_TOOL_MAX_READ_FILES = 20;
const AI_TOOL_MAX_EDITS = 50;
const AI_TOOL_SEARCH_MAX_NODES = 2000;
const AI_TOOL_SEARCH_LINE_MAX_CHARS = 240;
const AI_JAVASCRIPT_DEFAULT_TIMEOUT_MS = 30_000;
const AI_JAVASCRIPT_MAX_TIMEOUT_MS = 60 * 60 * 1000;
const AI_JAVASCRIPT_MAX_CODE_CHARS = 20_000;
const AI_JAVASCRIPT_MAX_FILE_COUNT = 1000;
const AI_JAVASCRIPT_MAX_LOGS = 100;
const AI_JAVASCRIPT_MAX_REQUEST_COUNT = 100;
const AI_JAVASCRIPT_MAX_PREPARE_REQUEST_COUNT = 200;
const AI_JAVASCRIPT_FAILURE_RECOVERY_HINT = "Inspect the structured error and correct the script, arguments, dependencies, or supported-runtime assumptions before retrying. If the task cannot run in the documented browser runtime, explain the limitation instead of silently changing the execution environment.";
const AI_JAVASCRIPT_MAX_RESULT_COLLECTION_ITEMS = 100;
const AI_JAVASCRIPT_MAX_RESULT_DEPTH = 5;
const SSH_OUTPUT_MAX_CHARS = 120000;
const SSH_COMMAND_DEFAULT_WAIT_SECONDS = 1;
const SSH_CONNECT_TIMEOUT_MS = 15000;
const WORKSPACE_FILE_ACTION_LIMIT = 1000;
const WORKSPACE_REFERENCE_FILE_LIMIT = 2000;
const WORKSPACE_REFERENCE_RESULT_LIMIT = 1000;
const WORKSPACE_SEARCH_FILE_LIMIT = 3000;
const WORKSPACE_SEARCH_RESULT_LIMIT = 500;
const MONACO_MODEL_SOFT_LIMIT = 150;
let monaco = null;
let monacoLoadPromise = null;
let prettierStandalonePromise = null;
const prettierPluginPromises = new Map();
let xtermBundlePromise = null;
let prepareRunScriptPromise = null;
let aiCompletionRequestSerial = 0;
let aiCompletionInFlight = false;
let aiCompletionAbortController = null;
let monacoLanguageIndex = null;

window.process ||= { env: {} };

const languageOptions = [
  ["plaintext", "Plain Text"], ["javascript", "JavaScript"], ["flow", "Flow"], ["typescript", "TypeScript"], ["html", "HTML"], ["vue", "Vue"], ["angular", "Angular"], ["handlebars", "Handlebars"], ["css", "CSS"], ["scss", "SCSS"], ["less", "Less"], ["json", "JSON"], ["jsonc", "JSONC"], ["json5", "JSON5"], ["markdown", "Markdown"], ["mdx", "MDX"], ["graphql", "GraphQL"], ["yaml", "YAML"], ["python", "Python"], ["go", "Go"], ["rust", "Rust"], ["java", "Java"], ["c", "C"], ["cpp", "C++"], ["csharp", "C#"], ["bat", "Batch"], ["dart", "Dart"], ["fsharp", "F#"], ["ini", "INI"], ["kotlin", "Kotlin"], ["php", "PHP"], ["r", "R"], ["ruby", "Ruby"], ["shell", "Shell"], ["powershell", "PowerShell"], ["sql", "SQL"], ["swift", "Swift"], ["xml", "XML"], ["dockerfile", "Dockerfile"], ["lua", "Lua"],
].map(([id, label]) => ({ id, label, labelKey: id === "plaintext" ? "language.plaintext" : "" }));

const aiReasoningEfforts = ["default", "low", "medium", "high", "xhigh", "max"];
const PREVIEW_TYPES = Object.freeze({
  html: Object.freeze({ languages: Object.freeze(["html"]), labelKey: "preview.html" }),
  markdown: Object.freeze({ languages: Object.freeze(["markdown", "mdx"]), labelKey: "preview.markdown" }),
});

function getPreviewType(file) {
  if (!file?.model && typeof file?.content !== "string") return "";
  return Object.entries(PREVIEW_TYPES).find(([, definition]) => definition.languages.includes(file.language))?.[0] || "";
}

function getPreviewTypeDefinition(type) {
  return PREVIEW_TYPES[type] || null;
}

const sshTerminalThemes = {
  dark: { background: "#1e1e1e", foreground: "#cccccc", cursor: "#ffffff", selectionBackground: "#264f78" },
  light: { background: "#ffffff", foreground: "#1f1f1f", cursor: "#1f1f1f", selectionBackground: "#add6ff" },
  solarizedDark: { background: "#002b36", foreground: "#839496", cursor: "#93a1a1", selectionBackground: "#073642" },
  monokai: { background: "#272822", foreground: "#f8f8f2", cursor: "#f8f8f0", selectionBackground: "#49483e" },
};

const sshTerminalThemeOptions = [
  { value: "dark", labelKey: "terminalTheme.dark" },
  { value: "light", labelKey: "terminalTheme.light" },
  { value: "solarizedDark", labelKey: "terminalTheme.solarizedDark" },
  { value: "monokai", labelKey: "terminalTheme.monokai" },
];

const shortcutItems = [
  { key: "save", labelKey: "shortcut.save" },
  { key: "format", labelKey: "shortcut.format" },
  { key: "commandPalette", labelKey: "shortcut.commandPalette" },
  { key: "search", labelKey: "shortcut.search" },
  { key: "findReferences", labelKey: "shortcut.findReferences" },
  { key: "preview", labelKey: "shortcut.preview" },
  { key: "toggleSidebar", labelKey: "shortcut.toggleSidebar" },
  { key: "fold", labelKey: "shortcut.fold" },
  { key: "unfold", labelKey: "shortcut.unfold" },
  { key: "foldAll", labelKey: "shortcut.foldAll" },
  { key: "unfoldAll", labelKey: "shortcut.unfoldAll" },
  { key: "aiComplete", labelKey: "shortcut.aiComplete" },
];

const TreeList = defineComponent({
  name: "TreeList",
  props: { nodes: Array, depth: Number, activePath: String, collapsedPaths: Object, dirtyPaths: Object },
  emits: ["open-file", "toggle-dir", "context-node"],
  setup(props, { emit }) {
    return () => h("ul", { class: "tree-list" }, props.nodes.map((node) => {
      const collapsed = node.kind === "directory" && props.collapsedPaths.has(node.path);
      const row = h("button", {
        class: ["tree-row", { active: node.path === props.activePath }],
        style: { paddingLeft: `${8 + props.depth * 14}px` },
        title: node.path,
        "aria-expanded": node.kind === "directory" ? String(!collapsed) : "false",
        onClick: () => node.kind === "directory" ? emit("toggle-dir", node.path) : emit("open-file", node),
        onContextmenu: (event) => { event.preventDefault(); event.stopPropagation(); emit("context-node", event, node); },
      }, [
        h("span", { class: ["chevron", "codicon", node.kind === "directory" ? (collapsed ? "codicon-chevron-right" : "codicon-chevron-down") : ""] }),
        h("span", { class: ["icon", "codicon", getTreeIconClass(node, collapsed)] }),
        h("span", { class: "name" }, node.name),
        props.dirtyPaths.has(node.path) ? h("span", { class: "tree-dirty" }, "•") : null,
      ]);
      return h("li", { key: node.path }, [row, node.kind === "directory" && node.children.length && !collapsed ? h(TreeList, { nodes: node.children, depth: props.depth + 1, activePath: props.activePath, collapsedPaths: props.collapsedPaths, dirtyPaths: props.dirtyPaths, onOpenFile: (file) => emit("open-file", file), onToggleDir: (path) => emit("toggle-dir", path), onContextNode: (event, item) => emit("context-node", event, item) }) : null]);
    }));
  },
});

const editorHost = ref(null);
const diffHost = ref(null);
const previewFrame = ref(null);
const aiMessagesEl = ref(null);
const sshTerminalHost = ref(null);
const editor = shallowRef(null);
const diffEditor = shallowRef(null);
const rootHandle = shallowRef(null);
const fileSession = shallowRef(null);
let workspaceGeneration = 0;
let refreshTreeSerial = 0;
const rootName = ref("");
const rootKind = ref("");
const diskTree = shallowRef([]);
const collapsedPaths = reactive(new Set());
const openFiles = reactive(new Map());
const externalWritePaths = new Map();
const pendingFileLoads = new Set();
const selectedChangePaths = reactive(new Set());
const activePath = ref("");
const activeDiffPath = ref("");
const previewVisible = ref(false);
const previewPageUrl = ref("");
const editorDatabase = markRaw(new EditorDatabase());
let localWorkspaceId;
const previewProvider = ref("auto");
const activeProvider = ref(null);
const previewSession = createPreviewSession({
  sandbox: {
    get provider() { return previewProvider.value; },
    baseUrl: { google: import.meta.env.VITE_PREVIEW_GOOGLE_URL, codesandbox: import.meta.env.VITE_PREVIEW_CODESANDBOX_URL },
  },
  readFile: readPreviewResource,
  stat: statPreviewResource,
  onNavigate: navigatePreviewDocument,
  maxFiles: WORKSPACE_REFERENCE_FILE_LIMIT,
  get maxBytes() { return fileSession.value?.fileSystem.policy.maxMemoryReadBytes; },
});
const previewCapture = ref(previewSession.getState().capture);
const previewViewportHost = ref(null);
const previewViewportControlsVisible = ref(false);
const previewViewport = ref(previewSession.getState().viewport);
const previewDisplay = ref(previewSession.getState().display);
const previewViewportWidth = ref(1440);
const previewViewportHeight = ref(900);
const previewViewportPreset = computed(() => {
  if (previewViewport.value.mode === "container") return "container";
  const size = `${previewViewport.value.width}x${previewViewport.value.height}`;
  return ["390x844", "768x1024", "1440x900"].includes(size) ? size : "custom";
});
let detachPreviewFrame = null;
const previewOwnerPath = ref("");
const previewPath = ref("");
const previewUrlSuffix = ref("");
const previewType = ref("");
const dirtyRevision = ref(0);
const activeView = ref("explorer");
const browserExtensionUrl = window.gtoolsBrowserConnect ? "" : `${import.meta.env.BASE_URL}browser-extension/browser-extension.zip`;
const browserConnection = shallowRef(null);
const browserConnecting = ref(false);
const browserConnectionStatus = computed(() => browserConnection.value ? "connected" : browserConnecting.value ? "connecting" : "disconnected");
const browserStatusText = computed(() => tr(`local.status.${browserConnectionStatus.value}`));
const browserDialog = reactive({ visible: false, loading: false, tabs: [], error: "" });
const browserDialogElement = ref(null);
let browserDialogOpener;
let browserListRequest = 0;

function resetBrowserDialog() {
  browserListRequest++;
  browserDialog.loading = false;
  browserDialog.tabs = [];
  browserDialog.error = "";
}

function refreshBrowserConnection() {
  browserConnection.value = browserAvailable() ? window.gtoolsBrowser : null;
  resetBrowserDialog();
  if (browserDialog.visible) void refreshBrowserTabs();
}

async function connectBrowserExtension(interactive = true) {
  browserConnecting.value = true;
  browserDialog.error = "";
  try {
    await connectExtension(interactive);
  } catch (error) {
    browserDialog.error = error.message;
  } finally {
    browserConnecting.value = false;
  }
}

function openBrowserDialog(event) {
  browserDialogOpener = event.currentTarget;
  browserDialog.visible = true;
  nextTick(() => browserDialogElement.value?.focus());
  void refreshBrowserTabs();
}

function closeBrowserDialog() {
  browserDialog.visible = false;
  resetBrowserDialog();
  nextTick(() => browserDialogOpener?.focus());
}

async function refreshBrowserTabs() {
  const call = browserConnection.value;
  if (!browserDialog.visible || !call) return;
  // 切回编辑器和手动刷新可能重叠，只展示当前连接最近一次请求的结果。
  const request = ++browserListRequest;
  browserDialog.loading = true;
  browserDialog.error = "";
  try {
    const tabs = await call("list");
    if (request === browserListRequest) browserDialog.tabs = tabs;
  } catch (error) {
    if (request === browserListRequest) browserDialog.error = error.message;
  } finally {
    if (request === browserListRequest) browserDialog.loading = false;
  }
}

const localExecutor = createLocalExecutorSession();
const localIsWindows = /Windows/i.test(navigator.userAgent);
const localDialog = reactive({ visible: false, platform: localIsWindows ? 'windows' : /Android/i.test(navigator.userAgent) ? 'android' : 'unix', terminal: 'powershell', token: '', listenAddress: '127.0.0.1', port: 0, template: localIsWindows ? 'powershell' : 'sh', connection: '', copied: false });
const localDialogElement = ref(null);
const localStatusButton = ref(null);
const localActiveTasks = localExecutor.activeTasks;
// 展开和停止请求状态只用于当前连接的界面，不进入设置或 AI 上下文。
const localTaskUi = ref({});
watch(() => localExecutor.state.connected, (connected) => { if (!connected) localTaskUi.value = {}; });
// 面板隐藏时不订阅任务变化，重新打开时只恢复仍在进行的展开项。
watch(() => {
  if (!localDialog.visible || !localExecutor.state.connected) return null;
  return localActiveTasks.value.filter((task) => localTaskUi.value[task.id]?.expanded).map((task) => task.id);
}, (ids) => localExecutor.setPanel(ids !== null, ids || []));
const localConnectionStatus = computed(() => localExecutor.state.connecting ? 'connecting' : localExecutor.state.connected ? (localExecutor.state.reachable ? 'connected' : 'unreachable') : 'disconnected');
const localStartup = computed(() => {
  try {
    if (['0.0.0.0', '::'].includes(localDialog.listenAddress.trim())) throw new Error(tr('local.specificAddress'));
    return { command: buildLocalStartupCommand({ language: getCurrentLocale(), platform: localDialog.platform, terminal: localDialog.terminal, token: localDialog.token, origin: location.origin, listenAddress: localDialog.listenAddress, port: localDialog.port,
      assetBase: new URL(`${import.meta.env.BASE_URL}local-executor/`, location.origin).href }), error: '' };
  } catch (error) { return { command: '', error: error.message }; }
});
watch(() => [localDialog.platform, localDialog.terminal, localDialog.listenAddress, localDialog.port, localDialog.token, getCurrentLocale()], () => { localDialog.copied = false; });
watch(() => localExecutor.state.shell, (shell) => { if (Object.hasOwn(COMMAND_WHITELIST_TEMPLATES, shell)) localDialog.template = shell; });
const sidePanelVisible = ref(true);
const sidebarResizing = ref(false);
const previewResizing = ref(false);
const sidebarWidth = ref(DEFAULT_SIDEBAR_WIDTH);
const previewWidth = ref(DEFAULT_PREVIEW_WIDTH);
const keybindingDisposables = [];
const inlineCompletionDisposables = [];
const referenceProviderDisposables = [];
const workspaceFileActionDisposables = [];
let workspaceFileActionKey = "";
let editorOpenerDisposable = null;
const workspaceModelPaths = new Set();
const status = reactive({ left: tr("status.ready"), right: tr("status.loaded") });
const contextMenu = reactive({ visible: false, x: 0, y: 0, node: null });
const changesContextMenu = reactive({ visible: false, x: 0, y: 0, file: null });
const dialogInput = ref(null);
const dialogSelect = ref(null);
const dialogOptionInput = ref(null);
const dialogPrimaryButton = ref(null);
const dialogState = reactive({ visible: false, mode: "alert", title: "", message: "", value: "", inputLabel: "", placeholder: "", selectOptions: [], optionLabel: "", optionHint: "", optionChecked: false, optionDisabled: false, confirmLabel: "", cancelLabel: "", tone: "default", selectOnFocus: false, closeOnBackdrop: true });
const settings = reactive(loadSettings());
const aiClient = createAiClient({
  protocol: "openai",
  connection: () => ({ baseUrl: settings.ai.baseUrl.trim() || defaultAiSettings.baseUrl, apiKey: settings.ai.apiKey }),
});
applyLocalExecutorSettings();
watch(() => [localDialog.listenAddress, localDialog.port, localDialog.token], ([listenAddress, port, token]) => {
  // 输入过程允许暂时为空或不完整，仅将合法值写入设置，避免覆盖上次配置。
  try {
    const address = normalizeExecutorListenAddress(listenAddress);
    if (!['0.0.0.0', '::'].includes(address)) settings.localExecutor.listenAddress = address;
  } catch { /* 启动命令区域负责展示参数错误。 */ }
  if (Number.isSafeInteger(port) && port >= 0 && port <= 65535) settings.localExecutor.port = port;
  try { settings.localExecutor.token = normalizeExecutorToken(token); } catch { /* 输入未完成时不覆盖已保存值。 */ }
  // 设置只单向覆盖连接草稿，编辑草稿不反向修改设置。
  localDialog.connection = buildLocalConnectionDraft(localDialog);
});
const localAutoApprove = computed({
  get: () => localExecutor.state.autoApprove,
  set: (value) => {
    localExecutor.state.autoApprove = value === true;
    settings.localExecutor.autoApprove = value === true;
    if (value === true) {
      localExecutor.state.autoReview = false;
      settings.localExecutor.autoReview = false;
    }
  },
});
const localAutoReview = computed({
  get: () => localExecutor.state.autoReview,
  set: (value) => {
    localExecutor.state.autoReview = value === true;
    settings.localExecutor.autoReview = value === true;
    if (value === true) {
      localExecutor.state.autoApprove = false;
      settings.localExecutor.autoApprove = false;
    }
  },
});
const localWhitelistText = computed({
  get: () => localExecutor.state.whitelistText,
  set: (value) => {
    localExecutor.state.whitelistText = value;
    // 输入即保存；断开连接清理会话时不删除用户配置。
    settings.localExecutor.whitelist = normalizeCommandWhitelist(value);
  },
});
settings.locale = getCurrentLocale();
const maxMemoryReadMb = computed({
  get: () => bytesToMegabytes(settings.maxMemoryReadBytes),
  set: (value) => { settings.maxMemoryReadBytes = megabytesToBytes(value, DEFAULT_MAX_MEMORY_READ_BYTES); },
});
const maxMemoryWriteMb = computed({
  get: () => bytesToMegabytes(settings.maxMemoryWriteBytes),
  set: (value) => { settings.maxMemoryWriteBytes = megabytesToBytes(value, DEFAULT_MAX_MEMORY_WRITE_BYTES); },
});
const sshSessions = reactive(new Map());
const activeSshTerminalId = ref("");
const sshRevision = ref(0);
const sshDialog = reactive({ visible: false, mode: "create", draft: createSshDraft() });
const sftpDialog = reactive({ visible: false, mode: "upload", connectionId: "", connectionName: "", localPath: "", remotePath: "", useUnsaved: true });
const sftpTasks = reactive([]);
const sftpTasksCollapsed = ref(true);
const aiCredentialStore = markRaw(new AiCredentialStore());
let disableEditorPwa = null;
let aiSessionSerial = 0;
const aiSessions = reactive([]);
const aiSessionDraft = reactive(createAiSessionDraft());
const activeAiSessionId = ref("");
const activeAiSession = computed(() => aiSessions.find((session) => session.id === activeAiSessionId.value) || null);
const screenWakeLockSupported = typeof navigator.wakeLock?.request === "function";
const editorVisible = ref(document.visibilityState === "visible");
const screenWakeLockInterrupted = ref(false);

function updateEditorVisibility() {
  editorVisible.value = document.visibilityState === "visible";
  if (!editorVisible.value) void flushAiSessionChanges();
}

const shouldKeepScreenAwake = computed(() => screenWakeLockSupported && settings.ai.keepScreenAwake && editorVisible.value &&
  Boolean(aiSessionDraft.agent.submission || aiSessions.some(session => session.agent.task || session.agent.submission)));

watch(shouldKeepScreenAwake, async (needed, _, onCleanup) => {
  screenWakeLockInterrupted.value = false;
  if (!needed) return;
  let cancelled = false;
  let lock;
  const release = () => lock?.release().catch(error => console.warn("Failed to release screen wake lock", error));
  onCleanup(() => {
    cancelled = true;
    void release();
  });
  try {
    lock = await navigator.wakeLock.request("screen");
    // 授权返回时任务可能已结束，或页面已切到后台。
    if (cancelled) return void release();
    screenWakeLockInterrupted.value = lock.released;
    lock.addEventListener("release", () => {
      if (!cancelled) screenWakeLockInterrupted.value = true;
    }, { once: true });
  } catch {
    if (!cancelled) screenWakeLockInterrupted.value = true;
  }
});

const aiInteractionRequests = new Map();
const aiMessages = computed(() => activeAiSession.value?.messages || []);
// 仅限制聊天区域的渲染范围，搜索、计数和模型输入仍读取完整会话。
const aiVisibleMessageCount = ref(AI_MESSAGES_INITIAL_COUNT);
const visibleAiMessages = computed(() => aiMessages.value.slice(-aiVisibleMessageCount.value));
const aiMarkdownCache = new WeakMap();
const aiAttachments = computed(() => activeAiSession.value?.pendingAttachments || aiSessionDraft.pendingAttachments);
const aiSessionTitleInput = ref(null);
const aiAttachmentInput = ref(null);
const aiInteractionInput = ref(null);
const aiInteractionPrimaryButton = ref(null);
const aiHistorySearchInput = ref(null);
const aiSessionTitleEditing = ref(false);
const aiSessionMenuVisible = ref(false);
const aiHistoryVisible = ref(false);
const aiHistoryQuery = ref("");
const aiSessionWriter = new AiSessionWriter(editorDatabase, serializeAiSession);
const aiStreamFlushers = new Map();
let aiSessionStorageClosed = false;
let aiMessagesFollowOutput = true;
const aiPrompt = computed({
  get: () => activeAiSession.value?.prompt ?? aiSessionDraft.prompt,
  set: (value) => {
    const session = activeAiSession.value;
    (session || aiSessionDraft).prompt = value;
    // 未发送的草稿只影响当前页面的历史排序。
    if (session) session.updatedAt = Date.now();
  },
});
const aiSessionAgentModel = computed({
  get: () => activeAiSession.value?.agentModel ?? aiSessionDraft.agentModel,
  set: (value) => {
    if (activeAiSession.value) activeAiSession.value.agentModel = String(value || "").trim();
    else aiSessionDraft.agentModel = String(value || "").trim();
  },
});
const aiSessionReasoningEffort = computed({
  get: () => activeAiSession.value?.reasoningEffort ?? aiSessionDraft.reasoningEffort,
  set: (value) => {
    const reasoningEffort = aiReasoningEfforts.includes(value) ? value : defaultAiSettings.reasoningEffort;
    if (activeAiSession.value) activeAiSession.value.reasoningEffort = reasoningEffort;
    else aiSessionDraft.reasoningEffort = reasoningEffort;
  },
});
const aiSessionTitle = computed({
  get: () => activeAiSession.value?.title ?? aiSessionDraft.title,
  set: (value) => {
    const session = activeAiSession.value;
    (session || aiSessionDraft).title = String(value || "");
    if (session) markAiSessionChanged(session);
  },
});
const aiSessionSaved = computed({
  get: () => Boolean(activeAiSession.value?.saved ?? aiSessionDraft.saved),
  set: (value) => {
    const session = activeAiSession.value;
    (session || aiSessionDraft).saved = Boolean(value);
    if (!session) return;
    session.updatedAt = Date.now();
    aiStreamFlushers.get(session.id)?.();
    void aiSessionWriter.schedule(session.id, session.saved ? session : null, 0);
  },
});
const aiSubmitting = computed(() => Boolean((activeAiSession.value || aiSessionDraft).agent.submission));
const aiBusy = computed(() => Boolean(activeAiSession.value?.busy || activeAiSession.value?.titleBusy || aiSubmitting.value));
const aiCanInterrupt = computed(() => Boolean(activeAiSession.value?.agent.task));
const aiCanSend = computed(() => !aiSubmitting.value && !activeAiSession.value?.titleBusy && (!activeAiSession.value?.busy || aiCanInterrupt.value));
const aiAvailableModels = ref([]);
const aiModelsLoading = ref(false);
const agentsMdContent = ref("");
const agentModelToAdd = ref("");
const searchQuery = ref("");
const searchReplaceText = ref("");
const searchMatchCase = ref(false);
const searchResults = ref([]);
const searchBusy = ref(false);
const searchSearched = ref(false);
let searchSerial = 0;
const aiAgentModelOptions = computed(() => uniqueStrings([...getAgentModels(), ...aiSessions.map((session) => session.agentModel)]));
const aiModelOptions = computed(() => uniqueStrings([settings.ai.completionModel, settings.ai.imageModel, settings.ai.reviewModel, ...aiAgentModelOptions.value, defaultAiSettings.completionModel, defaultAiSettings.imageModel, ...aiAvailableModels.value]));
const aiContextLength = computed(() => formatAiUsage(activeAiSession.value?.contextUsage));
const canResetAiConversation = computed(() => Boolean(aiPrompt.value.trim() || aiMessages.value.length || (activeAiSession.value && getAiTouchedFiles(activeAiSession.value).length)));
const aiHistoryGroups = computed(() => groupAiSessionDrawerItems(aiSessions
  .filter((session) => matchesAiHistoryQuery(session, aiHistoryQuery.value))
  .sort((left, right) => right.updatedAt - left.updatedAt)));
// Monaco 也会直接修改原始文件对象。只在待合并的文件发生变化时通知文件树。
const pendingTreeFiles = computed((previous) => {
  dirtyRevision.value;
  const files = Array.from(openFiles.values()).filter((file) => file.isNew || file.deleted);
  return previous?.length === files.length && files.every((file, index) => file === previous[index]) ? previous : files;
});
const tree = computed(() => {
  const nodes = cloneTreeDirectories(diskTree.value);
  for (const file of pendingTreeFiles.value) upsertPendingFileNode(nodes, file);
  sortTreeNodes(nodes, new Intl.Collator(getCurrentLocale(), { sensitivity: "base" }));
  return nodes;
});

const openFileList = computed(() => {
  dirtyRevision.value;
  return Array.from(openFiles.values()).filter((file) => !file.closed);
});
const dirtyFiles = computed(() => {
  dirtyRevision.value;
  return Array.from(openFiles.values()).filter((file) => file.dirty);
});
const selectedChangeFiles = computed(() => {
  dirtyRevision.value;
  return dirtyFiles.value.filter((file) => selectedChangePaths.has(file.path));
});
const allChangesSelected = computed(() => dirtyFiles.value.length > 0 && dirtyFiles.value.every((file) => selectedChangePaths.has(file.path)));
const dirtyPathSet = computed((previous) => {
  // 文件和父目录共用一份标记，连续输入时复用未变化的集合。
  const paths = new Set();
  for (const file of dirtyFiles.value) {
    let path = file.path;
    while (path && !paths.has(path)) {
      paths.add(path);
      path = getParentFilePath(path);
    }
  }
  if (previous?.size !== paths.size) return paths;
  for (const path of paths) if (!previous.has(path)) return paths;
  return previous;
});
const activeFile = computed(() => {
  dirtyRevision.value;
  return openFiles.get(activePath.value);
});
const activeTextFile = computed(() => isTextFileState(activeFile.value) ? activeFile.value : null);
const activeImageFile = computed(() => activeFile.value?.fileType === "image" ? activeFile.value : null);
const activeUnsupportedFile = computed(() => activeFile.value?.fileType === "unsupported" ? activeFile.value : null);
const activeDiffFile = computed(() => {
  dirtyRevision.value;
  return activeDiffPath.value ? openFiles.get(activeDiffPath.value) : null;
});
const activeDiffImageFile = computed(() => activeDiffFile.value?.fileType === "image" && !activeDiffFile.value.deleted ? activeDiffFile.value : null);
const activeDiffUnsupportedFile = computed(() => {
  const file = activeDiffFile.value;
  return file && !isTextFileState(file) && (file.fileType === "unsupported" || file.deleted) ? file : null;
});
const displayedImageFile = computed(() => activeDiffImageFile.value || (!activeDiffPath.value ? activeImageFile.value : null));
const activeLanguage = computed({ get: () => activeGitTab.value ? getLanguageId(activeGitTab.value.file.name) : activeFile.value?.language || "plaintext", set: (value) => { if (activeFile.value) activeFile.value.language = value; } });
const activePreviewType = computed(() => getPreviewType(activeTextFile.value));
const canPreviewActiveFile = computed(() => Boolean(activePreviewType.value));
const previewLabelKey = computed(() => getPreviewTypeDefinition(previewType.value)?.labelKey || "action.preview");
const previewPaneVisible = computed(() => Boolean(previewVisible.value && previewPath.value && previewType.value));
const activeFilePreviewVisible = computed(() => Boolean(previewPaneVisible.value && previewOwnerPath.value === activePath.value && !activeSshTerminal.value));
const sshFeatureEnabled = computed(() => isBackendEnabled());
const sshTerminalTabs = computed(() => {
  sshRevision.value;
  return Array.from(sshSessions.values()).filter((session) => session.tabOpen);
});
const activeSshTerminal = computed(() => {
  sshRevision.value;
  return activeSshTerminalId.value ? sshSessions.get(activeSshTerminalId.value) || null : null;
});
const dialogIconClass = computed(() => {
  if (isPromptDialogMode(dialogState.mode)) return "codicon-edit";
  if (dialogState.mode.startsWith("confirm")) return dialogState.tone === "danger" ? "codicon-warning" : "codicon-question";
  return dialogState.tone === "danger" ? "codicon-error" : "codicon-info";
});

watch(currentLocale, (locale, previousLocale) => {
  const previousMessages = codeEditorMessages[previousLocale]?.codeEditor || {};
  if (status.left === previousMessages["status.ready"] && status.right === previousMessages["status.loaded"]) {
    setStatus(tr("status.ready"), tr("status.loaded"));
  }
  settings.locale = locale;
  document.documentElement.lang = locale;
  if (monaco) registerKeybindings();
});
watch(() => aiMessages.value.length, (length, previousLength) => {
  if (length <= AI_MESSAGES_INITIAL_COUNT) aiVisibleMessageCount.value = AI_MESSAGES_INITIAL_COUNT;
  else if (!aiMessagesFollowOutput) {
    // 阅读历史时，新消息不能挤掉顶部已显示的内容。
    aiVisibleMessageCount.value = Math.min(length, Math.max(AI_MESSAGES_INITIAL_COUNT, aiVisibleMessageCount.value + length - previousLength));
  }
  nextTick(scrollAiMessagesToBottom);
});
watch(() => activeView.value === "ai" && sidePanelVisible.value, (visible) => {
  if (visible) nextTick(scrollAiMessagesToBottom);
});
watch(activeSshTerminalId, () => { nextTick(attachActiveSshTerminal); });
watch(activeAiSessionId, () => {
  aiVisibleMessageCount.value = AI_MESSAGES_INITIAL_COUNT;
  aiMessagesFollowOutput = true;
  aiSessionTitleEditing.value = false;
  aiSessionMenuVisible.value = false;
  nextTick(() => {
    scrollAiMessagesToBottom(true);
    focusActiveAiInteraction();
  });
});
watch(searchMatchCase, () => { if (searchSearched.value && searchQuery.value.trim()) runGlobalSearch(); });
watch(() => dirtyFiles.value.map((file) => file.path).join("\0"), pruneSelectedChangePaths);
watch(previewPaneVisible, () => { nextTick(layoutVisibleEditors); });
watch([previewFrame, previewViewportHost], ([frame, container]) => {
  detachPreviewFrame?.();
  detachPreviewFrame = frame && container ? previewSession.attachFrame(frame, { container }) : null;
});
watch([() => previewViewport.value.width, () => previewViewport.value.height], ([width, height]) => {
  if (width > 0 && height > 0) {
    previewViewportWidth.value = width;
    previewViewportHeight.value = height;
  }
});
watch([previewVisible, previewPath, previewUrlSuffix], () => { previewTargetSerial += 1; }, { flush: "sync" });
watch(diskTree, () => { void updatePreviewContent(); });
watch(settings, () => {
  syncFileOperationPolicy();
  persistSettings();
}, { deep: true });
persistSettings();

let editorReady;
onMounted(() => {
  window.addEventListener("gtools-browser-change", refreshBrowserConnection);
  window.addEventListener("focus", refreshBrowserTabs);
  refreshBrowserConnection();
  void connectBrowserExtension(false);
  editorReady = initializeEditor();
  return editorReady;
});

async function initializeEditor() {
  document.addEventListener("visibilitychange", updateEditorVisibility);
  updateEditorVisibility();
  document.documentElement.lang = getCurrentLocale();
  const pageTitle = document.title;
  const pageDescription = document.querySelector('meta[name="description"]')?.content || pageTitle;
  disableEditorPwa = enableEditorPwa({
    name: pageTitle,
    shortName: pageTitle,
    description: pageDescription,
    startUrl: CODE_EDITOR_PWA_PATH,
    scope: CODE_EDITOR_PWA_PATH,
    icon: "/pwa-code-editor-icon.svg",
    meta: {
      "theme-color": "#0f172a",
      "mobile-web-app-capable": "yes",
      "apple-mobile-web-app-capable": "yes",
      "apple-mobile-web-app-title": pageTitle,
      "apple-mobile-web-app-status-bar-style": "black-translucent"
    }
  });
  applyChromeTheme();
  await promptImportSettingsFromUrl();
  await restoreSavedAiSessions();
  monaco = await loadMonaco();
  registerFormatters();
  editor.value = markRaw(monaco.editor.create(editorHost.value, {
    automaticLayout: true,
    fontFamily: "Consolas, 'Courier New', monospace",
    fontLigatures: true,
    lineNumbersMinChars: 4,
    roundedSelection: false,
    scrollBeyondLastLine: false,
    contextmenu: true,
    smoothScrolling: true,
    tabSize: 2,
    theme: settings.theme,
    fontSize: settings.fontSize,
    wordWrap: settings.wordWrap ? "on" : "off",
    minimap: { enabled: settings.minimap },
    inlineSuggest: { enabled: true, mode: "prefix", suppressSuggestions: false },
  }));
  diffEditor.value = markRaw(monaco.editor.createDiffEditor(diffHost.value, {
    automaticLayout: true,
    originalEditable: false,
    readOnly: false,
    renderSideBySide: true,
    theme: settings.theme,
    fontSize: settings.fontSize,
    wordWrap: settings.wordWrap ? "on" : "off",
    minimap: { enabled: settings.minimap },
  }));
  registerKeybindings();
  registerInlineCompletions();
  registerReferenceProviders();
  registerWorkspaceEditorOpener();
  registerCompletionInvalidation();
  setStatus(tr("status.ready"), tr("status.loaded"));
  document.addEventListener("click", hideAllContextMenus);
  document.addEventListener("keydown", handleGlobalCommandPaletteShortcut);
  window.addEventListener("resize", hideAllContextMenus);
  window.addEventListener("resize", scheduleActiveSshTerminalFit);
  window.addEventListener("beforeunload", beforeUnload);
  window.addEventListener("pagehide", handlePageHide);
}

onBeforeUnmount(() => {
  window.removeEventListener("gtools-browser-change", refreshBrowserConnection);
  window.removeEventListener("focus", refreshBrowserTabs);
  disconnectExtension();
  document.removeEventListener("visibilitychange", updateEditorVisibility);
  resetGitPanel();
  localExecutor.dispose();
  disableEditorPwa?.();
  formatterDisposables.splice(0).forEach((disposable) => disposable.dispose());
  workspaceFileActionDisposables.splice(0).forEach((disposable) => disposable.dispose());
  editorOpenerDisposable?.dispose();
  editorOpenerDisposable = null;
  referenceProviderDisposables.splice(0).forEach((disposable) => disposable.dispose());
  keybindingDisposables.splice(0).forEach((disposable) => disposable.dispose());
  inlineCompletionDisposables.splice(0).forEach((disposable) => disposable.dispose());
  abortAiCompletionRequest();
  cancelRunningSftpTasks();
  aiSessionDraft.agent.submission?.controller.abort();
  aiSessions.forEach((session) => stopAiSession(session));
  aiSessions.forEach((session) => session.titleAbortController?.abort());
  const pendingWrites = flushAiSessionChanges();
  aiSessionStorageClosed = true;
  void pendingWrites.then(() => editorDatabase.close()).catch((error) => console.warn("Failed to close AI session storage", error));
  aiSessions.forEach((session) => disposeAiMessageResources(session.messages));
  closeAllSshSessions({ disposeTerminal: true });
  diffEditor.value?.setModel(null);
  editor.value?.setModel(null);
  openFiles.forEach((file) => disposeFileModels(file, { force: true }));
  disposeWorkspaceModels({ force: true });
  previewWindow.dispose();
  previewSession.dispose();
  editor.value?.dispose();
  diffEditor.value?.dispose();
  document.removeEventListener("click", hideAllContextMenus);
  document.removeEventListener("keydown", handleGlobalCommandPaletteShortcut);
  window.removeEventListener("resize", hideAllContextMenus);
  window.removeEventListener("resize", scheduleActiveSshTerminalFit);
  window.removeEventListener("beforeunload", beforeUnload);
  window.removeEventListener("pagehide", handlePageHide);
});

function tr(key, params = {}) {
  return t(`codeEditor.${key}`, params);
}

function getCurrentLocale() {
  return currentLocale.value || currentLocale || defaultSettings.locale;
}

function togglePreview() {
  if (activeFilePreviewVisible.value) {
    closePreview();
  } else {
    openPreview();
  }
}

function openPreview(file = activeTextFile.value, suffix = "") {
  const type = getPreviewType(file);
  if (!file || !type) return;
  previewTargetSerial += 1;
  // 预览目标仅在显式打开时切换，阻止收集期间的旧文档状态覆盖本次目标。
  previewSyncSerial = ++previewRenderSerial;
  previewOwnerPath.value = file.path;
  previewPath.value = file.path;
  previewUrlSuffix.value = suffix;
  previewType.value = type;
  previewVisible.value = true;
  void updatePreviewContent({ force: true });
}

function closePreview(path = previewOwnerPath.value) {
  if (previewOwnerPath.value !== path) return;
  previewRenderSerial += 1;
  previewVisible.value = false;
  previewOwnerPath.value = "";
  if (previewWindow.getClientCount()) return;
  clearPreviewContent();
}

function clearPreviewContent() {
  previewWindow.clear();
  previewSession.reset();
}

function resetPreviewState(path = "") {
  if (path && previewOwnerPath.value !== path && previewPath.value !== path) return;
  previewRenderSerial += 1;
  previewVisible.value = false;
  previewOwnerPath.value = "";
  previewPath.value = "";
  previewUrlSuffix.value = "";
  previewType.value = "";
  previewWindow.reset(tr("action.preview"));
  clearPreviewContent();
}

function layoutVisibleEditors() {
  gitPreviewEditor?.layout();
  editor.value?.layout();
  diffEditor.value?.layout();
  scheduleActiveSshTerminalFit();
}

let previewRenderSerial = 0;
let previewSyncSerial = 0;
let previewTargetSerial = 0;
let previewRenderPromise = Promise.resolve();
let previewRenderError = "";
const previewWindow = createPreviewWindow(previewSession, {
  onClientsChanged: (count) => {
    if (!previewPaneVisible.value && !count) clearPreviewContent();
  },
  onUrlChanged: (url) => { previewPageUrl.value = url; },
  getLocale: getCurrentLocale,
});

previewSession.subscribe((state) => {
  activeProvider.value = state.provider;
  previewCapture.value = state.capture;
  previewViewport.value = state.viewport;
  previewDisplay.value = state.display;
  if (!state.path || !state.content || state.error) return;
  if (previewRenderError?.code === "PREVIEW_BRIDGE_TIMEOUT" && state.ready && state.path === previewPath.value && state.suffix === previewUrlSuffix.value) previewRenderError = "";
  if (!previewSyncSerial && (previewPath.value !== state.path || previewUrlSuffix.value !== state.suffix)) {
    previewPath.value = state.path;
    previewUrlSuffix.value = state.suffix;
  }
});

async function togglePreviewCapture() {
  if (previewCapture.value.status === "active") previewSession.stopCapture();
  else {
    try { await previewSession.startCapture(); }
    catch (error) { if (error.name !== "AbortError") reportError("error.openFile", error); }
  }
}

async function applyPreviewViewport(value = { width: previewViewportWidth.value, height: previewViewportHeight.value }) {
  try { await previewSession.setViewport(value); }
  catch (error) { reportError("error.openFile", error); }
}

function selectPreviewViewport(value) {
  const [width, height] = value.split("x").map(Number);
  void applyPreviewViewport(value === "container" ? null : { width, height });
}

function notifyPreviewFileChanged(path) {
  if (previewSession.invalidateFile(path)) void updatePreviewContent({ paths: [path] });
}

function updatePreviewContent(options) {
  previewRenderError = "";
  const pending = renderPreviewContent(options);
  const serial = previewRenderSerial;
  previewRenderPromise = pending;
  // 界面继续报告错误，AI 则等待原始 Promise，不能把渲染失败当成成功。
  return pending.catch((error) => {
    if (previewRenderPromise === pending && serial === previewRenderSerial) {
      previewRenderError = error;
      reportError("error.openFile", error);
    }
  });
}

async function renderPreviewContent({ force = false, paths, navigation } = {}) {
  const serial = ++previewRenderSerial;
  const workspace = captureWorkspace();
  const path = previewPath.value;
  const suffix = previewUrlSuffix.value;
  if (!previewPaneVisible.value && !previewWindow.getClientCount()) return;
  if (!path) return;

  previewSyncSerial = serial;
  try {
    await nextTick();
    if (!isCurrentWorkspace(workspace) || previewPath.value !== path || previewUrlSuffix.value !== suffix) return;
    if (!previewPaneVisible.value && !previewWindow.getClientCount()) return;
    const state = previewSession.getState();
    if (force || state.path !== path || state.suffix !== suffix) await previewSession.open(path + suffix, navigation);
    else if (paths) await previewSession.notifyChanges(paths);
    else await previewSession.checkChanges();
  } finally {
    if (previewSyncSerial === serial) previewSyncSerial = 0;
  }
}

// 预览只读取工作区可见文件，避免脚本通过构造路径读取隐藏目录和常见凭据文件。
function previewResourceNode(path) {
  if (path.split("/").some(part => shouldHideName(part) || part.startsWith("."))) return null;
  if (/(?:^|\/)(?:env\.(?:ini|txt)|id_(?:rsa|ed25519)|[^/]+\.(?:key|pem|pfx|p12))$/i.test(path)) return null;
  const file = openFiles.get(path);
  if (file?.deleted) return null;
  if (file?.dirty || file?.isNew) return file;
  // 未改动的标签页可能仍持有旧的磁盘快照，以最新的文件树为准。
  const node = findNodeByPath(diskTree.value, path);
  return node?.kind === "file" ? node : null;
}

async function statPreviewResource(path) {
  const node = previewResourceNode(path);
  if (!node) return null;
  if (node.fileType === "text" && node.model) return { version: `${node.model.id}:${node.model.getVersionId()}:${node.language}` };
  const blob = getActiveBlobFile(node);
  if (blob) return { version: blob };
  return node;
}

async function readPreviewResource(path) {
  const file = previewResourceNode(path);
  if (!file) return null;
  const workspace = captureWorkspace();
  if (file.fileType === "text" || (!file.fileType && isKnownTextEntry(file))) {
    const language = openFiles.get(path)?.language || getLanguageId(file.name);
    const content = file.model?.getValue() ?? await workspace.session.readText(path);
    assertCurrentWorkspace(workspace);
    return { content, mimeType: getPreviewMimeType({ language, name: file.name }) };
  }
  const content = getActiveBlobFile(file) || await workspace.session.readBlob(path);
  assertCurrentWorkspace(workspace);
  workspace.session.fileSystem.policy.assertMemoryRead(path, content.size);
  return {
    content,
    mimeType: getMimeType(file.name, "") || content.type || file.mimeType || "application/octet-stream",
  };
}

function navigatePreviewDocument(path, suffix = "", navigation) {
  try {
    const normalized = normalizePreviewFilePath(path);
    const file = previewResourceNode(normalized);
    if (!file) throw new Error(`File not found: ${normalized}`);
    const language = openFiles.get(normalized)?.language || getLanguageId(file.name);
    const type = getPreviewType({ language, content: "" });
    if (!type) throw new Error(`File is not previewable: ${normalized}`);
    previewPath.value = normalized;
    previewUrlSuffix.value = /^[?#]/.test(String(suffix || "")) ? String(suffix) : "";
    previewType.value = type;
    void updatePreviewContent({ force: true, navigation });
  } catch (error) {
    reportError("error.openFile", error);
  }
}

function normalizePreviewFilePath(path) {
  const normalized = String(path || "").replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+/g, "/");
  if (!normalized || normalized.split("/").some((part) => !part || part === "." || part === "..")) throw new Error(tr("error.invalidPath"));
  return normalized;
}

function getPreviewMimeType(file) {
  const byLanguage = { css: "text/css", javascript: "text/javascript", typescript: "text/typescript", html: "text/html", markdown: "text/markdown", mdx: "text/markdown", json: "application/json", svg: "image/svg+xml", xml: "application/xml" };
  return byLanguage[file.language] || getMimeType(file.name) || "text/plain";
}

const dialogQueue = [];
let activeDialogResolve = null;

function showAlert(message, options = {}) {
  return showDialog({ mode: "alert", message, title: options.title || tr("dialog.alertTitle"), tone: options.tone, confirmLabel: options.confirmLabel || tr("dialog.ok"), closeOnBackdrop: options.closeOnBackdrop });
}

function showConfirm(message, options = {}) {
  return showDialog({ mode: "confirm", message, title: options.title || tr("dialog.confirmTitle"), tone: options.tone, confirmLabel: options.confirmLabel || tr("dialog.ok"), cancelLabel: options.cancelLabel || tr("dialog.cancel"), closeOnBackdrop: options.closeOnBackdrop });
}

function showConfirmWithOption(message, option, options = {}) {
  return showDialog({ mode: "confirm-option", message, option, title: options.title || tr("dialog.confirmTitle"), tone: options.tone, confirmLabel: options.confirmLabel || tr("dialog.ok"), cancelLabel: options.cancelLabel || tr("dialog.cancel"), closeOnBackdrop: options.closeOnBackdrop });
}

function showPrompt(message, defaultValue = "", options = {}) {
  return showDialog({ mode: "prompt", message, value: defaultValue, title: options.title || tr("dialog.promptTitle"), inputLabel: options.inputLabel, placeholder: options.placeholder || "", confirmLabel: options.confirmLabel || tr("dialog.ok"), cancelLabel: options.cancelLabel || tr("dialog.cancel"), selectOnFocus: options.selectOnFocus, closeOnBackdrop: options.closeOnBackdrop });
}

function showPromptWithOption(message, defaultValue, option, options = {}) {
  return showDialog({ mode: "prompt-option", message, value: defaultValue, option, title: options.title || tr("dialog.promptTitle"), inputLabel: options.inputLabel, placeholder: options.placeholder || "", confirmLabel: options.confirmLabel || tr("dialog.ok"), cancelLabel: options.cancelLabel || tr("dialog.cancel"), selectOnFocus: options.selectOnFocus, closeOnBackdrop: options.closeOnBackdrop });
}

function showSelectWithOption(message, defaultValue, selectOptions, option, options = {}) {
  return showDialog({ mode: "select-option", message, value: defaultValue, selectOptions, option, title: options.title || tr("dialog.promptTitle"), inputLabel: options.inputLabel, confirmLabel: options.confirmLabel || tr("dialog.ok"), cancelLabel: options.cancelLabel || tr("dialog.cancel"), closeOnBackdrop: options.closeOnBackdrop });
}

function getImmediateOnlyFileActionOption() {
  return {
    label: tr("fileAction.applyImmediately"),
    checked: true,
    disabled: true,
    hint: tr("fileAction.immediateOnlyHint"),
  };
}

function showDialog(options) {
  return new Promise((resolve) => {
    dialogQueue.push({ options, resolve });
    if (!dialogState.visible) openNextDialog();
  });
}

function openNextDialog() {
  const nextDialog = dialogQueue.shift();
  if (!nextDialog) return;
  activeDialogResolve = nextDialog.resolve;
  Object.assign(dialogState, {
    visible: true,
    mode: nextDialog.options.mode || "alert",
    title: nextDialog.options.title || tr("dialog.alertTitle"),
    message: nextDialog.options.message || "",
    value: nextDialog.options.value || "",
    inputLabel: nextDialog.options.inputLabel || tr("dialog.inputLabel"),
    placeholder: nextDialog.options.placeholder || "",
    selectOptions: nextDialog.options.selectOptions || [],
    optionLabel: nextDialog.options.option?.label || "",
    optionHint: nextDialog.options.option?.hint || "",
    optionChecked: Boolean(nextDialog.options.option?.checked),
    optionDisabled: Boolean(nextDialog.options.option?.disabled),
    confirmLabel: nextDialog.options.confirmLabel || tr("dialog.ok"),
    cancelLabel: nextDialog.options.cancelLabel || tr("dialog.cancel"),
    tone: nextDialog.options.tone || "default",
    selectOnFocus: Boolean(nextDialog.options.selectOnFocus),
    closeOnBackdrop: nextDialog.options.closeOnBackdrop !== false,
  });
  nextTick(() => {
    if (isPromptDialogMode(dialogState.mode)) {
      dialogInput.value?.focus();
      if (dialogState.selectOnFocus) dialogInput.value?.select();
      return;
    }
    if (isSelectDialogMode(dialogState.mode)) {
      dialogSelect.value?.focus();
      return;
    }
    if (isOptionDialogMode(dialogState.mode) && !dialogState.optionDisabled) {
      dialogOptionInput.value?.focus();
      return;
    }
    dialogPrimaryButton.value?.focus();
  });
}

function confirmDialog() {
  const value = isValueDialogMode(dialogState.mode) ? dialogState.value : true;
  settleDialog(isOptionDialogMode(dialogState.mode) ? { value, checked: dialogState.optionChecked } : value);
}

function cancelDialog() {
  settleDialog(isOptionDialogMode(dialogState.mode) ? null : (isValueDialogMode(dialogState.mode) ? null : false));
}

function isPromptDialogMode(mode) {
  return mode === "prompt" || mode === "prompt-option";
}

function isSelectDialogMode(mode) {
  return mode === "select" || mode === "select-option";
}

function isValueDialogMode(mode) {
  return isPromptDialogMode(mode) || isSelectDialogMode(mode);
}

function isOptionDialogMode(mode) {
  return mode === "confirm-option" || mode === "prompt-option" || mode === "select-option";
}

function settleDialog(result) {
  if (!activeDialogResolve) return;
  const resolve = activeDialogResolve;
  activeDialogResolve = null;
  dialogState.visible = false;
  resolve(result);
  nextTick(openNextDialog);
}

function loadMonaco() {
  if (!monacoLoadPromise) {
    monacoLoadPromise = Promise.all([
      import("@vscode/codicons/dist/codicon.css"),
      loadScript(`${MONACO_BASE_URL}/loader.js`),
    ]).then(() => new Promise((resolve, reject) => {
      globalThis.require.config({ paths: { vs: MONACO_BASE_URL } });
      globalThis.require(["vs/editor/editor.main"], () => resolve(globalThis.monaco), reject);
    }).catch((error) => {
      monacoLoadPromise = null;
      throw error;
    }));
  }
  return monacoLoadPromise;
}

function loadScript(src) {
  if (globalThis.require?.config) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error("Failed to load Monaco Editor"));
    document.head.append(script);
  });
}

function showPanel(view) {
  if (activeView.value === view && sidePanelVisible.value) {
    sidePanelVisible.value = false;
    if (view === "ai") closeAiHistory();
    nextTick(layoutVisibleEditors);
    return;
  }
  if (view !== "ai") closeAiHistory();
  activeView.value = view;
  sidePanelVisible.value = true;
  nextTick(layoutVisibleEditors);
}

function createSshDraft(source = {}) {
  return {
    id: source.id || "",
    name: source.name || "",
    host: source.host || "",
    port: Number(source.port) || 22,
    username: source.username || "",
    authType: source.authType === "privateKey" ? "privateKey" : "password",
    password: source.password || "",
    privateKey: source.privateKey || "",
    passphrase: source.passphrase || "",
    exposeToAi: Boolean(source.exposeToAi),
    ...normalizeCommandApprovalSettings(source),
    whitelistText: Array.isArray(source.whitelist) ? source.whitelist.join("\n") : String(source.whitelistText || ""),
  };
}

function openCreateSshDialog() {
  sshDialog.mode = "create";
  sshDialog.draft = createSshDraft({ port: 22 });
  sshDialog.visible = true;
}

function openEditSshDialog(connection) {
  sshDialog.mode = "edit";
  sshDialog.draft = createSshDraft(connection);
  sshDialog.visible = true;
}

function closeSshDialog() {
  sshDialog.visible = false;
}

function applySshWhitelistTemplateToDialog() {
  sshDialog.draft.whitelistText = String(settings.ssh.whitelistTemplate || DEFAULT_SSH_WHITELIST_TEMPLATE).trim();
}

function resetSshWhitelistTemplate() {
  settings.ssh.whitelistTemplate = DEFAULT_SSH_WHITELIST_TEMPLATE;
}

function applySshTerminalTheme() {
  sshSessions.forEach((session) => {
    session.terminal?.options && (session.terminal.options.theme = getSshTerminalTheme());
  });
}

function saveSshDialog() {
  const config = normalizeSshConfig(sshDialog.draft);
  if (!config.name || !config.host || !config.username) {
    showAlert(tr("ssh.error.required"), { tone: "danger" });
    return;
  }
  if (sshDialog.mode === "edit") {
    const index = settings.ssh.connections.findIndex((item) => item.id === config.id);
    if (index >= 0) settings.ssh.connections.splice(index, 1, config);
  } else {
    settings.ssh.connections.push({ ...config, id: createSshConfigId() });
  }
  closeSshDialog();
}

function normalizeSshConfig(value = {}) {
  const port = Math.max(1, Math.min(Number(value.port) || 22, 65535));
  return {
    id: value.id || "",
    name: String(value.name || "").trim(),
    host: String(value.host || "").trim(),
    port,
    username: String(value.username || "").trim(),
    authType: value.authType === "privateKey" ? "privateKey" : "password",
    password: value.authType === "privateKey" ? "" : String(value.password || ""),
    privateKey: value.authType === "privateKey" ? String(value.privateKey || "") : "",
    passphrase: value.authType === "privateKey" ? String(value.passphrase || "") : "",
    exposeToAi: Boolean(value.exposeToAi),
    ...normalizeCommandApprovalSettings(value),
    whitelist: normalizeCommandWhitelist(value.whitelistText ?? value.whitelist),
  };
}

function createSshConfigId() {
  return `ssh-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function deleteSshConfig(id) {
  const config = getSshConfigById(id);
  if (!config || isSshConnected(id)) return;
  const confirmed = await showConfirm(tr("ssh.confirmDelete", { name: config.name || config.host }), { title: tr("ssh.delete"), tone: "danger" });
  if (!confirmed) return;
  settings.ssh.connections = settings.ssh.connections.filter((item) => item.id !== id);
  disposeSshTerminal(sshSessions.get(id));
  sshSessions.delete(id);
  if (activeSshTerminalId.value === id) activeSshTerminalId.value = "";
  touchSshState();
  setStatus(tr("ssh.deletedStatus", { name: config.name || config.host }), "");
}

function getSshConfigById(id) {
  return settings.ssh.connections.find((connection) => connection.id === id) || null;
}

function isSshConnected(id) {
  sshRevision.value;
  return Boolean(sshSessions.get(id)?.connected);
}

async function connectSshConfig(config) {
  if (!sshFeatureEnabled.value) {
    await showAlert(tr("ssh.error.backendDisabled"), { tone: "danger" });
    return null;
  }
  const normalized = normalizeSshConfig(config);
  const existing = sshSessions.get(normalized.id);
  if (existing?.connected) {
    existing.tabOpen = true;
    activateSshTerminal(normalized.id);
    return existing;
  }
  let xtermBundle;
  try {
    xtermBundle = await loadXtermBundle();
  } catch (error) {
    await showAlert(`${tr("ssh.connectFailed")}: ${error.message}`, { tone: "danger" });
    return null;
  }
  closeSshSession(existing, { silent: true });
  const session = createSshSession(normalized, xtermBundle);
  sshSessions.set(normalized.id, session);
  activeGitTab.value = null;
  activeSshTerminalId.value = normalized.id;
  activeDiffPath.value = "";
  touchSshState();
  setStatus(tr("ssh.connecting", { name: session.title }), `${normalized.host}:${normalized.port}`);
  nextTick(attachActiveSshTerminal);

  let socket;
  try {
    session.websocketUrl = buildSshWebSocketUrl();
    socket = new WebSocket(session.websocketUrl);
  } catch (error) {
    failSshConnection(session, translateErrorMessage(error?.message));
    return session;
  }
  session.ws = socket;
  session.connectTimer = window.setTimeout(() => failSshConnection(session, tr("ssh.connectTimeout")), SSH_CONNECT_TIMEOUT_MS);
  socket.addEventListener("open", () => {
    fitSshTerminal(session);
    socket.send(JSON.stringify({ type: "connect", ...buildSshConnectPayload(normalized, session) }));
    startSshHeartbeat(session);
  });
  socket.addEventListener("message", (event) => handleSshWebSocketMessage(session, event.data));
  socket.addEventListener("close", (event) => {
    if (session.closing) {
      markSshSessionClosed(session);
      return;
    }
    if (!session.connected) {
      if (!session.connectFailed) failSshConnection(session, getSshWebSocketCloseReason(event));
      return;
    }
    const reason = getSshWebSocketCloseReason(event);
    if (reason) appendSshOutput(session, `\n[${new Date().toLocaleTimeString(getCurrentLocale())}] ${reason}\n`);
    markSshSessionClosed(session);
  });
  return session;
}

function createSshSession(config, xtermBundle) {
  return {
    configId: config.id,
    title: config.name || config.host,
    host: config.host,
    port: config.port,
    username: config.username,
    connected: false,
    connectionId: "",
    connectionInfo: null,
    output: "",
    tabOpen: true,
    ws: null,
    terminal: createXtermTerminal(xtermBundle.Terminal),
    fitAddon: createXtermFitAddon(xtermBundle.FitAddon),
    terminalAttached: false,
    terminalDataDisposable: null,
    terminalResizeObserver: null,
    cols: 120,
    rows: 30,
    heartbeatTimer: 0,
    connectTimer: 0,
    connectFailed: false,
    failureReason: "",
    closing: false,
    websocketUrl: "",
    startedAt: Date.now(),
    lastActiveAt: Date.now(),
    aiCommandCaptures: new Set(),
  };
}

function createXtermTerminal(TerminalClass) {
  const terminal = markRaw(new TerminalClass({
    cursorBlink: false,
    disableStdin: true,
    convertEol: true,
    fontFamily: "Consolas, 'Courier New', monospace",
    fontSize: 13,
    theme: getSshTerminalTheme(),
  }));
  return terminal;
}

function setSshTerminalInputEnabled(session, enabled) {
  if (!session?.terminal) return;
  session.terminal.options.disableStdin = !enabled;
  session.terminal.options.cursorBlink = Boolean(enabled);
  if (enabled) {
    session.terminal.focus();
  } else {
    session.terminal.blur?.();
  }
}

function createXtermFitAddon(FitAddonClass) {
  return markRaw(new FitAddonClass());
}

function loadXtermBundle() {
  if (!xtermBundlePromise) {
    xtermBundlePromise = Promise.all([
      import("@xterm/xterm"),
      import("@xterm/addon-fit"),
      import("@xterm/xterm/css/xterm.css"),
    ]).then(([xtermModule, fitAddonModule]) => {
      const TerminalClass = resolveModuleConstructor(xtermModule, "Terminal");
      const FitAddonClass = resolveModuleConstructor(fitAddonModule, "FitAddon");
      if (!TerminalClass || !FitAddonClass) throw new Error("Failed to load xterm");
      return { Terminal: TerminalClass, FitAddon: FitAddonClass };
    }).catch((error) => {
      xtermBundlePromise = null;
      throw error;
    });
  }
  return xtermBundlePromise;
}

function resolveModuleConstructor(module, name) {
  const defaultExport = module?.default;
  return module?.[name] || defaultExport?.[name] || (typeof defaultExport === "function" ? defaultExport : null);
}

function getSshTerminalTheme() {
  return sshTerminalThemes[settings.ssh.terminalTheme] || sshTerminalThemes.dark;
}

function attachActiveSshTerminal() {
  const session = activeSshTerminal.value;
  const host = sshTerminalHost.value;
  if (!session || !host) return;
  if (!session.terminal) {
    if (!xtermBundlePromise) return;
    xtermBundlePromise.then((bundle) => {
      if (session.terminal) return;
      session.terminal = createXtermTerminal(bundle.Terminal);
      session.fitAddon = createXtermFitAddon(bundle.FitAddon);
      touchSshState();
      nextTick(attachActiveSshTerminal);
    });
    if (!session.terminal) return;
  }
  if (!session.fitAddon) return;
  host.textContent = "";
  if (!session.terminalAttached) {
    if (session.fitAddon) session.terminal.loadAddon(session.fitAddon);
    session.terminal.open(host);
    session.terminalAttached = true;
    session.terminalDataDisposable = session.terminal.onData((data) => {
      if (session.connected && session.ws?.readyState === WebSocket.OPEN) session.ws.send(JSON.stringify({ type: "input", data }));
    });
    if (window.ResizeObserver) {
      session.terminalResizeObserver = new ResizeObserver(() => scheduleSshTerminalFit(session));
      session.terminalResizeObserver.observe(host);
    }
    if (session.output) session.terminal.write(session.output);
  } else if (session.terminal.element && session.terminal.element.parentElement !== host) {
    host.appendChild(session.terminal.element);
  }
  scheduleSshTerminalFit(session);
  session.terminal.focus();
}

function scheduleActiveSshTerminalFit() {
  const session = activeSshTerminal.value;
  if (session) scheduleSshTerminalFit(session);
}

function scheduleSshTerminalFit(session) {
  requestAnimationFrame(() => fitSshTerminal(session));
}

function fitSshTerminal(session) {
  if (!session?.terminal || !session.fitAddon || !session.terminal.element) return;
  try {
    session.fitAddon.fit();
    const cols = session.terminal.cols;
    const rows = session.terminal.rows;
    if (!cols || !rows) return;
    if (session.cols === cols && session.rows === rows) return;
    session.cols = cols;
    session.rows = rows;
    if (session.connected && session.ws?.readyState === WebSocket.OPEN) {
      session.ws.send(JSON.stringify({ type: "resize", cols, rows }));
    }
  } catch (error) {
    console.error("Failed to fit SSH terminal", error);
  }
}

function buildSshConnectPayload(config, session = null) {
  return {
    name: config.name,
    host: config.host,
    port: config.port,
    username: config.username,
    authType: config.authType,
    password: config.authType === "password" ? config.password : "",
    privateKey: config.authType === "privateKey" ? config.privateKey : "",
    passphrase: config.authType === "privateKey" ? config.passphrase : "",
    cols: session?.cols || 120,
    rows: session?.rows || 30,
  };
}

function buildSshWebSocketUrl() {
  const base = new URL(getBackendBaseUrl());
  base.protocol = base.protocol === "https:" ? "wss:" : "ws:";
  base.pathname = SSH_WEBSOCKET_PATH;
  base.search = "";
  const securityKey = String(settings.ssh.securityKey || "").trim();
  if (securityKey) base.searchParams.set("securityKey", securityKey);
  return base.href;
}

function openSftpDialog(mode, connection) {
  if (!connection) return;
  Object.assign(sftpDialog, {
    visible: true,
    mode,
    connectionId: connection.id,
    connectionName: connection.name || connection.host,
    localPath: activePath.value && mode === "upload" ? activePath.value : "",
    remotePath: "",
    useUnsaved: true,
  });
}

function closeSftpDialog() {
  sftpDialog.visible = false;
}

async function submitSftpDialog() {
  const config = getSshConfigById(sftpDialog.connectionId);
  if (!config) {
    await showAlert(tr("sftp.error.connectionMissing"), { tone: "danger" });
    return;
  }
  const options = {
    localPath: sftpDialog.localPath,
    remotePath: sftpDialog.remotePath,
    useUnsaved: Boolean(sftpDialog.useUnsaved),
  };
  closeSftpDialog();
  if (sftpDialog.mode === "upload") {
    void submitSftpUpload(config, options).catch((error) => showAlert(error.message || String(error), { tone: "danger" }));
  } else {
    void submitSftpDownload(config, options).catch((error) => showAlert(error.message || String(error), { tone: "danger" }));
  }
}

async function submitSftpUpload(config, { localPath, remotePath, useUnsaved = false } = {}) {
  validateSftpReady();
  const normalizedLocalPath = normalizeWorkspacePath(localPath);
  const normalizedRemotePath = normalizeSftpRemotePath(remotePath);
  const uploadSource = await getWorkspaceUploadSource(normalizedLocalPath, useUnsaved);
  const task = createSftpTask("upload", config, normalizedLocalPath, normalizedRemotePath, uploadSource.size);
  setStatus(tr("sftp.uploadStarted", { path: normalizedLocalPath }), normalizedRemotePath);
  void runSftpUploadTask(task, config, normalizedLocalPath, normalizedRemotePath, uploadSource);
  return formatSftpTaskForTool(task, "ai.summary.sftpSubmitted");
}

async function runSftpUploadTask(task, config, normalizedLocalPath, normalizedRemotePath, uploadSource) {
  try {
    const result = await uploadSftpBody(config, normalizedRemotePath, uploadSource.body, uploadSource.size, task, task.signal);
    if (completeSftpTask(task, uploadSource.size)) {
      setStatus(tr("sftp.uploadCompleted", { path: normalizedLocalPath }), normalizedRemotePath);
    }
    return { summary: tr("ai.summary.uploaded", { local: normalizedLocalPath, remote: normalizedRemotePath }), local_path: normalizedLocalPath, remote_path: normalizedRemotePath, size: result?.data?.size ?? uploadSource.size, result };
  } catch (error) {
    failSftpTask(task, error);
    console.error("SFTP upload failed", error);
  }
}

async function submitSftpDownload(config, { localPath, remotePath } = {}) {
  validateSftpReady();
  const normalizedLocalPath = normalizeWorkspacePath(localPath);
  const normalizedRemotePath = normalizeSftpRemotePath(remotePath);
  const opened = openFiles.get(normalizedLocalPath);
  if (opened?.dirty) throw new Error(`Local file has unsaved changes: ${normalizedLocalPath}`);
  const workspace = captureWorkspace();
  const task = createSftpTask("download", config, normalizedLocalPath, normalizedRemotePath, 0);
  setStatus(tr("sftp.downloadStarted", { path: normalizedRemotePath }), normalizedLocalPath);
  void runSftpDownloadTask(task, config, normalizedLocalPath, normalizedRemotePath, workspace);
  return formatSftpTaskForTool(task, "ai.summary.sftpSubmitted");
}

async function runSftpDownloadTask(task, config, normalizedLocalPath, normalizedRemotePath, workspace) {
  try {
    const size = await downloadSftpToWorkspace(config, normalizedRemotePath, normalizedLocalPath, task, task.signal, workspace);
    if (completeSftpTask(task, size)) {
      setStatus(tr("sftp.downloadCompleted", { path: normalizedRemotePath }), normalizedLocalPath);
    }
    return { summary: tr("ai.summary.downloaded", { local: normalizedLocalPath, remote: normalizedRemotePath }), local_path: normalizedLocalPath, remote_path: normalizedRemotePath, size };
  } catch (error) {
    failSftpTask(task, error);
    console.error("SFTP download failed", error);
  }
}

function validateSftpReady() {
  validateBackendEnabled();
  if (!isWorkspaceLoaded()) throw new Error(tr("sftp.error.workspaceRequired"));
}

function normalizeSftpRemotePath(path) {
  const value = String(path || "").trim();
  if (!value || value.endsWith("/")) throw new Error("remotePath is required");
  return value;
}

async function getWorkspaceUploadSource(path, useUnsaved) {
  const openedFile = openFiles.get(path);
  if (useUnsaved && openedFile) await awaitLatestStage(openedFile);
  const body = await fileSession.value.readBlob(path, { view: useUnsaved ? "effective" : "base" });
  return { body, size: body.size };
}

function createSftpTask(type, config, localPath, remotePath, total = 0) {
  const controller = new AbortController();
  const task = reactive({
    id: `sftp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    type,
    connectionId: config.id,
    connectionName: config.name || config.host,
    localPath,
    remotePath,
    status: "running",
    loaded: 0,
    total: Number(total) || 0,
    error: "",
    signal: controller.signal,
    cancel: () => controller.abort(),
  });
  sftpTasks.unshift(task);
  return task;
}

function completeSftpTask(task, total = task.total) {
  if (task.status === "cancelled") return false;
  task.status = "completed";
  task.loaded = Number(total) || task.loaded;
  task.total = Number(total) || task.total || task.loaded;
  task.cancel = null;
  return true;
}

function failSftpTask(task, error) {
  if (task.status === "cancelled") return;
  if (error?.name === "AbortError") {
    task.status = "cancelled";
    task.error = tr("sftp.cancelled");
  } else {
    task.status = "failed";
    task.error = translateErrorMessage(error?.message || String(error));
  }
  task.cancel = null;
}

function formatSftpTaskForTool(task, actionKey) {
  return {
    summary: tr("ai.summary.sftpTask", { action: actionKey ? tr(actionKey) : tr(`sftp.${task.type}`), id: task.id, status: tr(`sftp.status.${task.status}`), connection: `${task.connectionId} (${task.connectionName})`, local: task.localPath, direction: task.type === "upload" ? "→" : "←", remote: task.remotePath, error: task.error ? `; ${tr("ai.summary.error", { error: task.error })}` : "" }),
    task_id: task.id,
    type: task.type,
    status: task.status,
    connection: task.connectionName,
    connection_id: task.connectionId,
    local_path: task.localPath,
    remote_path: task.remotePath,
    loaded: task.loaded,
    total: task.total,
    progress: task.total ? Math.max(0, Math.min(100, Math.round((task.loaded / task.total) * 100))) : null,
    error: task.error || "",
  };
}

function cancelSftpTask(taskId) {
  const task = sftpTasks.find((item) => item.id === taskId);
  if (!task || !canCancelSftpTask(task)) return false;
  task.status = "cancelled";
  task.error = tr("sftp.cancelled");
  task.cancel?.();
  task.cancel = null;
  return true;
}

function canCancelSftpTask(task) {
  return task?.status === "running" && typeof task.cancel === "function";
}

function formatSftpTaskProgress(task) {
  const loaded = FileUtils.formatFileSize(task.loaded || 0);
  if (!task.total) return loaded;
  const total = FileUtils.formatFileSize(task.total);
  const percent = Math.max(0, Math.min(100, Math.round((task.loaded / task.total) * 100)));
  return `${loaded} / ${total} · ${percent}%`;
}

function uploadSftpBody(config, remotePath, body, size, task, externalSignal) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const url = buildSftpUrl(SFTP_UPLOAD_PATH, { remotePath, createDirs: "true" });
    let aborted = false;
    const abort = () => {
      aborted = true;
      xhr.abort();
    };
    if (externalSignal) {
      if (externalSignal.aborted) {
        reject(Object.assign(new Error(tr("sftp.cancelled")), { name: "AbortError" }));
        return;
      }
      externalSignal.addEventListener("abort", abort, { once: true });
    }
    xhr.open("POST", url.href);
    xhr.responseType = "text";
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    applySftpHeaders(xhr, config);
    task.total = Number(size) || 0;
    xhr.upload.onprogress = (event) => {
      task.loaded = event.loaded;
      if (event.lengthComputable) task.total = event.total;
    };
    xhr.onload = () => {
      if (externalSignal) externalSignal.removeEventListener("abort", abort);
      if (xhr.status < 200 || xhr.status >= 300) {
        reject(new Error(`${xhr.status} ${xhr.statusText}`));
        return;
      }
      try {
        resolve(parseBackendResult(xhr.responseText));
      } catch (error) {
        reject(error);
      }
    };
    xhr.onerror = () => {
      if (externalSignal) externalSignal.removeEventListener("abort", abort);
      reject(new Error("SFTP upload request failed"));
    };
    xhr.onabort = () => {
      if (externalSignal) externalSignal.removeEventListener("abort", abort);
      reject(Object.assign(new Error(tr("sftp.cancelled")), { name: aborted ? "AbortError" : "Error" }));
    };
    xhr.send(body);
  });
}

async function downloadSftpToWorkspace(config, remotePath, localPath, task, externalSignal, workspace) {
  const targetFile = isCurrentWorkspace(workspace) ? openFiles.get(localPath) : null;
  if (targetFile?.dirty) throw new Error(`Local file has unsaved changes: ${localPath}`);
  if (isExternalWritePath(localPath, workspace.generation)) throw new Error(`Local file is already being replaced: ${localPath}`);
  const writeKey = acquireExternalWritePath(localPath, workspace.generation);
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) abort();
    externalSignal.addEventListener("abort", abort, { once: true });
  }
  try {
    const response = await fetch(buildSftpUrl(SFTP_DOWNLOAD_PATH, { remotePath }), {
      method: "GET",
      headers: buildSftpHeaders(config),
      credentials: "omit",
      signal: controller.signal,
    });
    if (response.headers.get("content-type")?.includes("application/json")) {
      parseBackendResult(await response.text());
      throw new Error(tr("sftp.error.backendResponse"));
    }
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    if (isCurrentWorkspace(workspace) && openFiles.get(localPath)?.dirty) throw new Error(`Local file has unsaved changes: ${localPath}`);
    task.total = Number(response.headers.get("content-length")) || 0;
    if (!response.body) throw new Error("Streaming response body is unavailable for SFTP download");
    let loaded = 0;
    const progressStream = response.body.pipeThrough(new TransformStream({
      transform(chunk, streamController) {
        loaded += chunk.byteLength;
        task.loaded = loaded;
        streamController.enqueue(chunk);
      },
    }), { signal: controller.signal });
    await workspace.session.fileSystem.writeStream(localPath, progressStream, {
      createParents: true,
      signal: controller.signal,
      size: task.total || undefined,
    });
    if (isCurrentWorkspace(workspace)) {
      try {
        await reloadFileAfterExternalWrite(localPath, workspace);
      } catch (error) {
        console.warn(`SFTP download completed but workspace refresh failed: ${localPath}`, error);
      }
    }
    return loaded;
  } finally {
    releaseExternalWritePath(writeKey);
    if (externalSignal) externalSignal.removeEventListener("abort", abort);
  }
}

async function reloadFileAfterExternalWrite(path, workspace) {
  if (!isCurrentWorkspace(workspace)) return;
  const existing = openFiles.get(path);
  if (existing?.dirty) throw new Error(`Local file has unsaved changes: ${path}`);
  const wasActive = activePath.value === path;
  const wasClosed = existing?.closed ?? true;
  if (existing) removeFileState(path);
  workspace.session.revert(path);
  workspace.session.forgetBase(path);
  await refreshTree();
  if (!isCurrentWorkspace(workspace)) return;
  if (!existing) return;
  const reloaded = await ensureAnyFileState(path, { closed: wasClosed });
  if (wasActive || !wasClosed) activateFile(reloaded.path);
}

function buildSftpUrl(path, params = {}) {
  const url = new URL(`${getBackendBaseUrl()}${path}`);
  Object.entries(params).forEach(([key, value]) => {
    if (value != null && value !== "") url.searchParams.set(key, String(value));
  });
  return url;
}

function buildSftpHeaders(config) {
  const headers = new Headers();
  const securityKey = String(settings.ssh.securityKey || "").trim();
  if (securityKey) headers.set("X-Ssh-Security-Key", securityKey);
  headers.set("X-Ssh-Connect", encodeSshConnectHeader(buildSshConnectPayload(normalizeSshConfig(config))));
  return headers;
}

function applySftpHeaders(xhr, config) {
  buildSftpHeaders(config).forEach((value, name) => xhr.setRequestHeader(name, value));
}

function encodeSshConnectHeader(payload) {
  const json = JSON.stringify(payload);
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function parseBackendResult(text) {
  const result = JSON.parse(text || "{}");
  if (result.code !== 200) throw new Error(result.msg ? translateErrorMessage(result.msg) : tr("sftp.error.backendResponse"));
  return result;
}

function handleSshWebSocketMessage(session, raw) {
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    appendSshOutput(session, String(raw || ""));
    return;
  }
  if (event.type === "connected") {
    window.clearTimeout(session.connectTimer);
    session.connectTimer = 0;
    session.connectFailed = false;
    session.closing = false;
    session.connected = true;
    setSshTerminalInputEnabled(session, true);
    session.connectionId = event.connectionId || event.connection?.id || "";
    session.connectionInfo = event.connection || null;
    session.lastActiveAt = Date.now();
    appendSshOutput(session, `[${new Date().toLocaleTimeString(getCurrentLocale())}] ${tr("ssh.connected")}\n`);
    setStatus(tr("ssh.connectedStatus", { name: session.title }), session.connectionId);
    scheduleSshTerminalFit(session);
    return;
  }
  if (event.type === "output") {
    session.lastActiveAt = Date.now();
    appendSshOutput(session, event.data || "");
    return;
  }
  if (event.type === "closed") {
    const message = event.message ? translateErrorMessage(event.message) : tr("ssh.disconnected");
    appendSshOutput(session, `\n[${new Date().toLocaleTimeString(getCurrentLocale())}] ${message}\n`);
    markSshSessionClosed(session);
    return;
  }
  if (event.type === "error") {
    failSshConnection(session, event.message ? translateErrorMessage(event.message) : "");
    return;
  }
  touchSshState();
}

function failSshConnection(session, reason = "") {
  if (!session) return;
  window.clearTimeout(session.connectTimer);
  session.connectTimer = 0;
  session.connectFailed = true;
  session.failureReason = String(reason || "").trim();
  session.closing = false;
  session.connected = false;
  setSshTerminalInputEnabled(session, false);
  window.clearInterval(session.heartbeatTimer);
  session.heartbeatTimer = 0;
  const message = session.failureReason ? `${tr("ssh.connectFailed")}: ${session.failureReason}` : tr("ssh.connectFailed");
  appendSshOutput(session, `\n[${new Date().toLocaleTimeString(getCurrentLocale())}] ${message}\n`);
  setStatus(tr("ssh.connectFailedStatus"), session.failureReason || session.title);
}

function getSshWebSocketCloseReason(event) {
  const reason = String(event?.reason || "").trim();
  if (reason) return translateErrorMessage(reason);
  if (event?.code === 1006) return tr("ssh.websocketAbnormalClose");
  if (event?.code && event.code !== 1000) return tr("ssh.websocketClosed", { code: event.code });
  return "";
}

function appendSshOutput(session, data) {
  if (!session) return;
  const text = String(data || "");
  session.output = `${session.output || ""}${text}`.slice(-SSH_OUTPUT_MAX_CHARS);
  session.aiCommandCaptures?.forEach((capture) => {
    capture.output = `${capture.output}${text}`.slice(-SSH_OUTPUT_MAX_CHARS);
  });
  session.terminal?.write?.(text);
  touchSshState();
}

function startSshHeartbeat(session) {
  window.clearInterval(session.heartbeatTimer);
  session.heartbeatTimer = window.setInterval(() => {
    if (session.ws?.readyState === WebSocket.OPEN) session.ws.send(JSON.stringify({ type: "heartbeat" }));
  }, 25000);
}

function markSshSessionClosed(session) {
  if (!session) return;
  session.connected = false;
  session.closing = false;
  setSshTerminalInputEnabled(session, false);
  window.clearTimeout(session.connectTimer);
  session.connectTimer = 0;
  window.clearInterval(session.heartbeatTimer);
  session.heartbeatTimer = 0;
  setStatus(tr("ssh.closedStatus", { name: session.title }), "");
  touchSshState();
}

function disconnectSshConfig(id) {
  closeSshSession(sshSessions.get(id));
}

function closeSshSession(session, options = {}) {
  if (!session) return;
  session.closing = true;
  window.clearTimeout(session.connectTimer);
  session.connectTimer = 0;
  window.clearInterval(session.heartbeatTimer);
  session.heartbeatTimer = 0;
  if (session.ws?.readyState === WebSocket.OPEN) {
    try { session.ws.send(JSON.stringify({ type: "close" })); } catch {}
  }
  try { session.ws?.close(); } catch {}
  session.connected = false;
  setSshTerminalInputEnabled(session, false);
  if (!options.silent) appendSshOutput(session, `\n[${new Date().toLocaleTimeString(getCurrentLocale())}] ${tr("ssh.disconnected")}\n`);
  touchSshState();
}

function closeAllSshSessions(options = {}) {
  sshSessions.forEach((session) => {
    closeSshSession(session, { silent: true });
    if (options.disposeTerminal) disposeSshTerminal(session);
  });
}

function disposeSshTerminal(session) {
  if (!session) return;
  session.terminalResizeObserver?.disconnect?.();
  session.terminalResizeObserver = null;
  session.terminalDataDisposable?.dispose?.();
  session.terminalDataDisposable = null;
  session.terminal?.dispose?.();
  session.terminal = null;
  session.fitAddon = null;
  session.terminalAttached = false;
}

function activateSshTerminal(configId) {
  const session = sshSessions.get(configId);
  if (!session) return;
  session.tabOpen = true;
  activeGitTab.value = null;
  activeSshTerminalId.value = configId;
  activeDiffPath.value = "";
  diffEditor.value?.setModel(null);
  setStatus(session.title, session.connected ? tr("ssh.connected") : tr("ssh.disconnected"));
  nextTick(attachActiveSshTerminal);
}

function closeSshTerminalTab(configId) {
  const session = sshSessions.get(configId);
  if (!session) return;
  closeSshSession(session, { silent: true });
  disposeSshTerminal(session);
  session.tabOpen = false;
  sshSessions.delete(configId);
  if (activeSshTerminalId.value === configId) {
    activeSshTerminalId.value = "";
    activateLastOpenFile();
  }
  touchSshState();
}

function sendSshCommand(session, command) {
  if (!session?.connected || session.ws?.readyState !== WebSocket.OPEN) throw new Error(tr("ssh.disconnected"));
  session.ws.send(JSON.stringify({ type: "input", data: `${command}\n` }));
  session.lastActiveAt = Date.now();
  touchSshState();
}

function touchSshState() {
  sshRevision.value += 1;
}

const selectedGitCommit = computed(() => gitPanel.value?.commits.find(item => item.oid === gitPanel.value.revision));
const gitSync = computed(() => gitPanel.value?.sync);
const gitRemote = computed(() => gitSync.value?.remotes.find(item => item.name === gitSync.value.remote));
const canSyncGit = computed(() => canWriteGit.value && !gitPanel.value.loadingRemote && gitSync.value?.head?.ref === gitPanel.value.worktree.head.ref
  && gitSync.value.head.oid === gitPanel.value.worktree.head.oid);
const canWriteGit = computed(() => {
  const panel = gitPanel.value;
  return panel?.worktree && !panel.worktree.writeIssue && !panel.writing && !panel.loadingWorktree && !panel.loadingRepository;
});
const gitCommitTarget = computed(() => {
  const head = gitPanel.value?.worktree?.head;
  return head?.ref === "HEAD" ? "HEAD (" + head.oid.slice(0, 8) + ")" : head?.ref.replace(/^refs\/heads\//, "");
});

const gitTransferPhases = new Map([
  ["Counting objects", "countObjects"], ["Compressing objects", "compressObjects"],
  ["Receiving objects", "receiveObjects"], ["Resolving deltas", "resolveDeltas"],
]);

const gitActivity = computed(() => {
  const panel = gitPanel.value;
  if (activeView.value !== "git" || !sidePanelVisible.value || !panel) return null;
  const write = panel.writing;
  const progress = panel.scanProgress || write;
  if (!progress) return null;
  const phaseKey = gitTransferPhases.get(progress.gitPhase) || progress.phase;
  let phase = tr("git.progress." + phaseKey, { done: progress.done, total: progress.total });
  if (progress.total && ["fetch", "push", "checkout", "prepareIndex"].includes(progress.phase)) phase += " " + progress.done + "/" + progress.total;
  return {
    title: write ? tr(write.title, { path: write.path, count: write.count, branch: gitCommitTarget.value }) :
      tr(progress.background ? "git.progress.background" : "git.progress.scan"),
    detail: progress === write && write.count > 1 && write.currentPath
      ? tr("git.batchProgress", { path: write.currentPath, done: write.done, total: write.count, phase }) : phase,
    startedAt: write?.startedAt ?? progress.startedAt,
  };
});
const gitElapsedSeconds = ref(0);
watch(() => gitActivity.value?.startedAt, (startedAt, _, onCleanup) => {
  if (startedAt == null) return;
  const tick = () => { gitElapsedSeconds.value = Math.floor((performance.now() - startedAt) / 1000); };
  tick();
  const timer = window.setInterval(tick, 1000);
  onCleanup(() => window.clearInterval(timer));
});

watch([activeView, fileSession, gitPanel], ([view, session, panel], [previousView]) => {
  if (view !== "git" || !session) {
    if (panel?.scanProgress?.background) cancelGitScan(panel);
    return;
  }
  if (!panel) {
    gitPanel.value = shallowReactive({
      disk: session.fileSystem, name: rootName.value, repository: null, loadingRepository: false, repositoryError: "",
      worktree: null, worktreeOpen: true, stagedOpen: true, loadingWorktree: false, worktreeError: "",
      writing: null, scanProgress: null, writeError: "", message: "", repositoryAuthor: null,
      branches: [], currentBranch: "", branchRef: "", branchesError: "",
      sync: null, remoteError: "", loadingRemote: false, onlyUnpushed: false,
      controller: new AbortController(),
      commits: [], revision: "", baseRef: "", files: [], hasMore: false,
      loadingHistory: false, loadingFiles: false, historyError: "", filesError: "",
    });
    void refreshGitPanel();
  } else if (previousView !== "git" && panel.repository) {
    void refreshGitWorktree();
  }
});

function cancelGitScan(panel) {
  window.clearTimeout(gitRescanTimer);
  gitScanController?.abort();
  if (panel) {
    panel.scanProgress = null;
    panel.loadingWorktree = false;
  }
}

function resetGitPanel() {
  gitPanel.value?.controller.abort();
  cancelGitScan(gitPanel.value);
  for (const selection of Object.values(gitSelections)) {
    selection.paths.clear();
    selection.anchor = "";
  }
  gitAuthorInvalidField.value = "";
  activeGitTab.value = null;
  gitFileMenu.value = null;
  gitTabs.splice(0);
  gitPanel.value = null;
}

function gitFileRow(file) {
  const slash = file.path.lastIndexOf("/");
  return { ...file, name: file.path.slice(slash + 1), directory: slash < 0 ? "" : file.path.slice(0, slash) };
}

async function refreshGitWorktree({operation, previous, path, background = false} = {}) {
  const panel = gitPanel.value;
  if (!panel?.repository || (panel.writing && panel.writing !== operation)) return;
  cancelGitScan(panel);
  const controller = new AbortController();
  gitScanController = controller;
  panel.loadingWorktree = !background;
  const progress = shallowReactive({ phase: path ? "refreshFile" : "checkGit", startedAt: performance.now(), background });
  panel.scanProgress = progress;
  let lastUpdate = 0;
  function onProgress(event) {
    if (controller.signal.aborted) return;
    const now = performance.now();
    if (progress.phase === event.phase && event.done !== event.total && now - lastUpdate < 150) return;
    Object.assign(progress, event);
    lastUpdate = now;
  }
  panel.worktreeError = "";
  try {
    const { signal } = controller;
    const partial = path ? await panel.repository.refreshPath(path, previous, { signal }) : null;
    signal.throwIfAborted();
    const result = partial ?? await panel.repository.status({ signal, onProgress });
    if (controller.signal.aborted) return;
    panel.worktree = { ...result, staged: result.staged.map(gitFileRow), changes: result.changes.map(gitFileRow) };
    // 离开 Git 视图期间，其他客户端可能已切换分支。同步目标必须随 HEAD 重新计算。
    if (operation?.kind === "switchBranch" && previous.head.ref !== result.head.ref) {
      // 同一提交也可能属于不同分支，切换后跟随新的 HEAD 浏览历史并重新读取上游。
      panel.branchRef = "";
      await updateGitRefs(panel, true);
    } else if (panel.sync && !panel.loadingRemote && (panel.sync.head.ref !== result.head.ref || panel.sync.head.oid !== result.head.oid)) {
      void updateGitRefs(panel, panel.sync.head.ref !== result.head.ref);
    }
    for (const group of gitChangeGroups) {
      const selection = gitSelections[group.mode];
      const changes = new Map(result[group.files].map(file => [file.path, file.change]));
      for (const path of selection.paths) if (!changes.has(path)) selection.paths.delete(path);
      if (!changes.has(selection.anchor)) selection.anchor = "";
      const menu = gitFileMenu.value;
      if (menu?.group === group && menu.files.some(file => changes.get(file.path) !== file.change)) gitFileMenu.value = null;
    }
    for (const tab of [...gitTabs]) {
      if (tab.mode === "staged" && !result.staged.some(file => file.path === tab.file.path)) closeGitTab(tab);
    }
    if (partial && activeView.value === "git") {
      // A burst of file clicks shares one full scan. A new write can interrupt
      // it and still validates the displayed index and HEAD under the Git locks.
      gitRescanTimer = window.setTimeout(() => {
        if (gitPanel.value === panel && activeView.value === "git") void refreshGitWorktree({ background: true });
      }, 750);
    }
  } catch (error) {
    if (!controller.signal.aborted) {
      panel.worktree = null;
      panel.worktreeError = tr("git.statusUnavailable", { reason: error.message });
    }
  } finally {
    if (!controller.signal.aborted) {
      panel.loadingWorktree = false;
      panel.scanProgress = null;
    }
  }
}

async function refreshGitPanel() {
  const panel = gitPanel.value;
  if (!panel || panel.loadingRepository) return;
  panel.loadingRepository = true;
  panel.repositoryError = "";
  panel.writeError = "";
  try {
    const { openGitRepository } = await import("@/shared/git.js");
    if (panel !== gitPanel.value) return;
    const repository = await openGitRepository(panel.disk);
    if (panel !== gitPanel.value) return;
    panel.repository = repository;
    void refreshGitWorktree();
    void loadGitRemote(panel);
    const [, author] = await Promise.all([loadGitBranches(panel), repository.author().catch(() => null)]);
    panel.repositoryAuthor = author;
  } catch (error) {
    panel.repository = panel.worktree = panel.sync = null;
    panel.repositoryError = error.path === ".git" && ["FILE_NOT_FOUND", "FILE_NOT_DIRECTORY"].includes(error.code)
      ? tr("git.gitDir") : gitActionError(error);
  } finally {
    panel.loadingRepository = false;
  }
}

function gitActionError(error) {
  if (error.code === "HttpError") {
    const status = error.data.statusCode;
    return tr([401, 403, 203].includes(status) ? "git.authFailed" : "git.httpFailed", { status });
  }
  if (error.code === "SmartHttpError") return tr("git.invalidRemote");
  if (error.gitReason) return tr("git." + error.gitReason, { path: error.path });
  if (error.code === "FILE_PERMISSION_DENIED") return tr("git.writePermission", { path: error.path });
  return formatFileOperationError(error);
}

async function runGitWrite(kind, paths, action, state = gitPanel.value?.worktree) {
  if (!canWriteGit.value) return;
  const panel = gitPanel.value;
  const count = paths.length;
  const path = count === 1 ? paths[0] : "";
  const indexEdit = kind === "stage" || kind === "unstage";
  const quick = indexEdit && count === 1;
  const title = "git.progress." + kind + (indexEdit && count > 1 ? "Many" : "");
  const successTitle = quick ? (kind === "stage" ? "git.didStage" : "git.didUnstage") : "git.completed." + kind;
  cancelGitScan(panel);
  const operation = shallowReactive({ kind, path, count, title, done: 0, currentPath: "", phase: "waitWrite", startedAt: performance.now() });
  panel.writing = operation;
  panel.writeError = "";
  let completed = false;
  try {
    const result = await action(panel, state, event => {
      operation.gitPhase = event.gitPhase;
      operation.total = event.total;
      operation.phase = event.phase;
      if (event.path !== undefined) operation.currentPath = event.path;
      if (event.done !== undefined) operation.done = event.done;
    });
    completed = result !== false;
    return result;
  } catch (error) {
    completed = Boolean(error.published);
    const reason = gitActionError(error);
    panel.writeError = indexEdit && count > 1 && !completed
      ? tr("git.batchIndexFailed", { reason: error.path && !reason.includes(error.path) ? error.path + " · " + reason : reason }) : reason;
  } finally {
    const refreshStartedAt = performance.now();
    operation.title = completed && count ? successTitle : "git.progress.scan";
    if (gitPanel.value === panel) await refreshGitWorktree({ operation, previous: state, path: completed && quick ? path : "" });
    panel.writing = null;
    if (completed && count && gitPanel.value === panel && activeView.value === "git") {
      setStatus(tr(successTitle, { path, count }), tr("git.fileTiming", {
        operation: ((refreshStartedAt - operation.startedAt) / 1000).toFixed(2),
        refresh: ((performance.now() - refreshStartedAt) / 1000).toFixed(2),
      }));
    }
  }
}

async function loadGitRemote(panel, remote) {
  const request = Symbol();
  const initialHead = panel.worktree?.head;
  panel.loadingRemote = request;
  panel.remoteError = "";
  try {
    const sync = await panel.repository.remoteStatus({ remote, signal: panel.controller.signal });
    if (panel.loadingRemote !== request || panel !== gitPanel.value) return;
    // 统计期间可能已完成本地提交。仅在本次读取期间工作区更新且结果过期时重读。
    const current = panel.worktree?.head;
    if (current && current !== initialHead && (current.ref !== sync.head.ref || current.oid !== sync.head.oid)) {
      return loadGitRemote(panel, remote);
    }
    panel.sync = sync;
    if (sync.comparisonFailed) panel.remoteError = tr("git.comparisonFailed");
    if (panel.onlyUnpushed) {
      panel.onlyUnpushed = Boolean(sync.ahead);
      void loadGitCommits();
    }
  } catch (error) {
    if (panel.loadingRemote !== request || panel !== gitPanel.value) return;
    panel.sync = null;
    panel.onlyUnpushed = false;
    panel.remoteError = gitActionError(error);
  } finally {
    if (panel.loadingRemote === request) panel.loadingRemote = false;
  }
}

function toggleUnpushed() {
  const panel = gitPanel.value;
  panel.onlyUnpushed = !panel.onlyUnpushed;
  panel.branchRef = panel.currentBranch;
  panel.commits = [];
  panel.baseRef = panel.revision = "";
  void loadGitCommits();
}

function validGitHost(credential) {
  const host = gitCredentialHost(credential.host);
  return host && settings.git.credentials.filter(item => gitCredentialHost(item.host) === host).length === 1;
}

function addGitCredential() {
  settings.git.credentials.push({ host: "", username: "", token: "" });
  nextTick(() => gitCredentialsSection.value?.querySelector(".git-credential:last-child input")?.focus());
}

async function updateGitRefs(panel, resetRemote = false) {
  if (panel !== gitPanel.value) return;
  if (resetRemote) panel.onlyUnpushed = false;
  await Promise.all([loadGitRemote(panel, resetRemote ? undefined : panel.sync?.selectedRemote), loadGitBranches(panel)]);
}

async function loadGitBranches(panel) {
  try {
    const { current, branches } = await panel.repository.listBranches();
    if (panel !== gitPanel.value) return;
    panel.branchesError = "";
    panel.currentBranch = current;
    panel.branches = branches;
    if (!branches.some(branch => branch.ref === panel.branchRef)) selectGitBranch(current);
    else if (!panel.onlyUnpushed) await loadGitCommits();
  } catch (error) {
    panel.branchesError = gitActionError(error);
  }
}

async function createGitBranch(revision) {
  const panel = gitPanel.value;
  const oid = revision || panel.worktree.head.oid;
  const name = await showPrompt(tr("git.branchHint", { oid: oid.slice(0, 8) }), "", {
    title: tr("git.createBranch"), inputLabel: tr("git.branchName"), confirmLabel: tr("git.createBranch"),
  });
  if (!name?.trim() || gitPanel.value !== panel) return;
  const created = await runGitWrite("createBranch", [], async () => {
    const result = await panel.repository.createBranch(name.trim(), oid);
    await updateGitRefs(panel);
    return result;
  });
  if (created && gitPanel.value === panel) setStatus(tr("git.completed.createBranch", { name: name.trim() }), "Git");
}

async function switchGitBranch(branch) {
  const panel = gitPanel.value;
  const switched = await runGitWrite("switchBranch", [], async (_, state, onProgress) => {
    await checkoutGitWorkspace(panel, state, panel.repository.switchBranch, {
      branch: branch.name, signal: panel.controller.signal, onProgress,
    });
    return true;
  });
  if (switched && gitPanel.value === panel) setStatus(tr("git.completed.switchBranch", { name: branch.name }), "Git");
}

function canRunGitSync(kind) {
  if (!canSyncGit.value) return false;
  const sync = gitSync.value;
  if (kind === "push") return Boolean(sync.head.oid && sync.pushBranch && sync.pushUrl);
  return Boolean(gitRemote.value && (kind === "fetch" || sync.branch));
}

async function syncGit(kind) {
  if (!canRunGitSync(kind)) return;
  const panel = gitPanel.value;
  const { sync } = panel;
  const { configVersion } = sync;
  const remote = kind === "push" ? sync.pushRemote : sync.remote;
  const branch = kind === "push" ? sync.pushBranch : sync.branch;
  const sourceUrl = kind === "push" ? sync.pushUrl : gitRemote.value.url;
  const url = gitHttpsUrl(sourceUrl);
  const synced = await runGitWrite(kind, [], async (_, state, onProgress) => {
    if (!url) throw new Error(tr("git.invalidRemote"));
    const { host } = new URL(url);
    const credential = settings.git.credentials.find(item => gitCredentialHost(item.host) === host);
    if (credential && !validGitHost(credential)) throw new Error(tr("git.invalidHost"));
    const backendUrl = isBackendEnabled() ? getBackendBaseUrl() : "";
    if (backendUrl && credential?.token && new URL(backendUrl).protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(new URL(backendUrl).hostname)) {
      throw new Error(tr("git.secureBackend"));
    }
    if (kind === "push" || (credential?.token && backendUrl && new URL(backendUrl).origin !== location.origin)) {
      onProgress({ phase: "confirmRemote" });
      const destination = kind === "push" ? tr("git.pushTarget", { from: gitCommitTarget.value, branch }) : tr("git." + kind);
      const lines = [destination, remote + " · " + url];
      if (kind !== "push") lines.push(tr("git.via", { url: backendUrl }));
      const confirmed = await showConfirm(lines.join("\n"), { title: tr("git." + kind), confirmLabel: tr("git." + kind) });
      if (!confirmed || gitPanel.value !== panel) return false;
    }
    const transport = createGitTransport({ url, credential: credential && { ...credential, host }, backendUrl, signal: panel.controller.signal });
    const options = { ...transport, remote, branch, configVersion, sourceUrl, onProgress };
    try {
      onProgress({ phase: "connect" });
      if (kind === "pull") await checkoutGitWorkspace(panel, state, panel.repository.pull, options);
      else if (kind === "fetch") await panel.repository.fetch(options);
      else await panel.repository.push(state, options);
      return true;
    } catch (error) {
      if (error instanceof TypeError && !backendUrl && /fetch|network/i.test(error.message)) throw new Error(tr("git.directFailed"));
      throw error;
    } finally {
      // 即使快进被拒绝，fetch 也可能已经成功更新远程跟踪分支。
      onProgress({ phase: "refreshHistory" });
      await updateGitRefs(panel);
    }
  });
  if (synced && panel === gitPanel.value) setStatus(tr("git.completed." + kind), remote + (kind === "fetch" ? "" : "/" + branch));
}

async function checkoutGitWorkspace(panel, state, checkout, options) {
  const workspace = captureWorkspace();
  function beforeWrite() {
    assertCurrentWorkspace(workspace);
    if (gitPanel.value !== panel || hasUnsavedFiles() || workspace.session.listChanges().length) throw new Error(tr("git.dirtyWorktree"));
  }
  beforeWrite();
  let lock;
  const views = [];
  const affected = new Map();
  async function beforeCheckout(paths) {
    beforeWrite();
    if (hasExternalWriteUnder("", workspace.generation)) throw new Error(tr("git.workspaceBusy"));
    // 在切换磁盘内容期间阻止其他文件操作，等待已经开始的加载结束。
    lock = acquireExternalWritePath("", workspace.generation);
    await awaitPendingFileLoads(workspace, "");
    const candidates = gitEditorPaths(workspace);
    const editorPaths = await gitDiskEditorPaths(paths, workspace);
    for (const [path, { same }] of editorPaths) {
      for (const name of same) {
        if (!candidates.has(name)) continue;
        await awaitLatestStage(openFiles.get(name));
        affected.set(name, path);
        views.push(...captureOpenFileViews(name, path));
      }
    }
    beforeWrite();
  }
  let result;
  let deleted;
  try {
    try {
      result = await checkout(state, { ...options, beforeWrite, beforeCheckout });
    } catch (error) {
      if (!error.published || !error.result?.paths) throw error;
      result = error.result;
      panel.writeError = gitActionError(error);
    }
    if (!isCurrentWorkspace(workspace) || !result.paths.length) return;
    deleted = new Set(result.deleted);
    for (const [name, path] of affected) {
      // 极短的发布窗口中用户仍可能敲入内容，保留草稿让保存流程核对冲突。
      if (openFiles.get(name)?.dirty || workspace.session.hasChange(name)) continue;
      workspace.session.forgetBase(name);
      removeFileState(name, { removed: deleted.has(path) });
      if (workspaceModelPaths.delete(name)) monaco?.editor.getModel(getWorkspaceModelUri(name))?.dispose();
    }
  } finally {
    if (lock) releaseExternalWritePath(lock);
  }
  options.onProgress({ phase: "refreshWorkspace" });
  touchDirtyState();
  if (!await refreshTree({ workspace })) throw new Error(tr("git.workspaceRefreshFailed"));
  await restoreOpenFileViews(views.filter(view => !deleted.has(view.newPath)), workspace);
}

function toggleGitStage(file, kind) {
  return writeGitIndex(kind, [file.path]);
}

function writeGitIndex(kind, paths, state) {
  return runGitWrite(kind, paths, async (panel, snapshot, onProgress) => {
    const single = paths.length === 1;
    if (kind === "unstage") return single ? panel.repository.unstage(paths[0], snapshot, { onProgress })
      : panel.repository.unstagePaths(paths, snapshot, { onProgress });
    const eolByPath = new Map();
    while (true) {
      try {
        if (single) return await panel.repository.stage(paths[0], snapshot, { eol: eolByPath.get(paths[0]), onProgress });
        return await panel.repository.stagePaths(paths, snapshot, { eolByPath, onProgress });
      } catch (error) {
        const path = error.path || (single && paths[0]);
        if (error.gitReason !== "chooseEol" || !paths.includes(path) || eolByPath.has(path)) throw error;
        onProgress({ phase: "waitEol", path });
        const choice = await showDialog({ mode: single ? "select" : "select-option", title: tr("git.stage", { path }), message: tr("git.chooseEol"),
          option: single ? undefined : { label: tr("git.applyRemainingEol") },
          inputLabel: tr("git.lineEndings"), value: "disk", selectOptions: [
            { value: "disk", label: tr("git.keepEol") }, { value: "lf", label: tr("git.normalizeEol") },
          ] });
        if (!choice || panel !== gitPanel.value) return false;
        const eol = single ? choice : choice.value;
        eolByPath.set(path, eol);
        if (choice.checked) {
          for (const other of paths) if (!eolByPath.has(other)) eolByPath.set(other, eol);
        }
        onProgress({ phase: "waitWrite", path: "", done: 0 });
      }
    }
  }, state);
}

function gitEditorPaths(workspace) {
  const candidates = new Set([...openFiles.keys(), ...workspaceModelPaths, ...workspace.session.listChanges().map(change => change.path)]);
  for (const load of pendingFileLoads) if (load.generation === workspace.generation) candidates.add(load.path);
  return candidates;
}

function foldedGitPath(path) {
  return path.normalize("NFC").toLowerCase();
}

async function gitWorkingFileHandle(root, path) {
  const parts = path.split("/");
  let parent = root;
  for (const part of parts.slice(0, -1)) parent = await parent.getDirectoryHandle(part);
  return parent.getFileHandle(parts.at(-1));
}

async function gitDiskEditorPaths(paths, workspace) {
  const selected = new Set(paths);
  const bySpelling = new Map();
  const candidates = gitEditorPaths(workspace);
  for (const path of paths) candidates.add(path);
  for (const path of candidates) {
    const key = foldedGitPath(path);
    if (!bySpelling.has(key)) bySpelling.set(key, []);
    bySpelling.get(key).push(path);
  }
  const root = rootHandle.value;
  const result = new Map();
  for (const path of paths) {
    const same = [path];
    const spellings = bySpelling.get(foldedGitPath(path));
    result.set(path, { same, spellings });
    if (spellings.length === 1) continue;
    // 只对可能是同一文件的路径比较原生句柄，区分大小写的磁盘可以有两个独立文件。
    const target = await gitWorkingFileHandle(root, path);
    if (typeof target.isSameEntry !== "function") throw new Error(tr("git.unverifiedFile", { path }));
    for (const other of spellings) {
      if (other === path || !await workspace.session.fileSystem.isSameFileTarget(other, target)) continue;
      if (selected.has(other)) throw new Error(tr("git.sameDiskTarget", { path, other }));
      same.push(other);
    }
  }
  assertCurrentWorkspace(workspace);
  return result;
}

function discardGitChanges(files, state) {
  const paths = files.map(file => file.path);
  const untracked = new Set(files.filter(file => file.change === "untracked").map(file => file.path));
  return runGitWrite("discard", paths, async (panel, snapshot, onProgress) => {
    const workspace = captureWorkspace();
    let editorPaths = await gitDiskEditorPaths(paths, workspace);
    function assertNoDraft(path) {
      assertCurrentWorkspace(workspace);
      if (gitPanel.value !== panel) throw new Error(tr("git.stateChanged"));
      for (const name of editorPaths.get(path).same) {
        if (openFiles.get(name)?.dirty || workspace.session.hasChange(name)) throw new Error(tr("git.unsavedDiskAction", { path: name }));
      }
    }
    function checkAvailable(path) {
      assertNoDraft(path);
      if (editorPaths.get(path).same.some(name => hasExternalWriteOverlap(name, workspace.generation))) throw new Error(tr("git.diskActionBusy", { path }));
    }
    function beforeWrite(path) {
      assertNoDraft(path);
      // 核对仓库期间可能又打开了另一种拼写的文件，身份须在下次操作中重新确认。
      const key = foldedGitPath(path);
      for (const name of gitEditorPaths(workspace)) {
        if (!editorPaths.get(path).spellings.includes(name) && foldedGitPath(name) === key) throw new Error(tr("git.unverifiedFile", { path: name }));
      }
    }

    // 确认框展示前记录磁盘版本，用户确认后不能覆盖这期间产生的新版本。
    const versions = new Map();
    for (const path of paths) {
      checkAvailable(path);
      const entry = await panel.disk.stat(path);
      if (entry.kind !== "file" || entry.version == null) throw new Error(tr("git.unverifiedFile", { path }));
      versions.set(path, entry.version);
    }
    if (gitPanel.value !== panel || !isCurrentWorkspace(workspace)) return false;
    onProgress({ phase: "confirmDiskAction" });
    const tracked = paths.filter(path => !untracked.has(path));
    const sections = [];
    if (tracked.length) sections.push([tr("git.confirm.discardTracked", { count: tracked.length }), ...tracked].join("\n"));
    if (untracked.size) sections.push([tr("git.confirm.discardUntracked", { count: untracked.size }), ...untracked].join("\n"));
    const label = tr("git.discard");
    const confirmed = await showConfirm(sections.join("\n\n"), { title: label, confirmLabel: label, tone: "danger" });
    if (!confirmed || gitPanel.value !== panel || !isCurrentWorkspace(workspace)) return false;

    const locks = [];
    const changed = new Set();
    const openViews = [];
    let currentPath = "";
    const problems = [];
    try {
      editorPaths = await gitDiskEditorPaths(paths, workspace);
      for (const path of paths) {
        currentPath = path;
        checkAvailable(path);
        for (const name of editorPaths.get(path).same) locks.push(acquireExternalWritePath(name, workspace.generation));
      }
      for (const path of paths) {
        currentPath = path;
        for (const name of editorPaths.get(path).same) {
          await awaitPendingFileLoads(workspace, name);
          await awaitLatestStage(openFiles.get(name));
          if (!untracked.has(path)) openViews.push(...captureOpenFileViews(name));
        }
        assertNoDraft(path);
      }
      for (const path of paths) {
        currentPath = path;
        const progress = event => onProgress({ ...event, path, done: changed.size });
        progress({ phase: "checkGit" });
        const options = { expectedVersion: versions.get(path), beforeWrite, onProgress: progress };
        try {
          if (untracked.has(path)) await panel.repository.deleteUntrackedPath(path, snapshot, options);
          else await panel.repository.discardPath(path, snapshot, options);
        } catch (error) {
          if (error.published) changed.add(path);
          throw error;
        }
        changed.add(path);
      }
    } catch (error) {
      problems.push((currentPath ? currentPath + " · " : "") + gitActionError(error));
    } finally {
      try {
        if (isCurrentWorkspace(workspace)) {
          // 释放占用前移除旧模型，后续打开或保存只能从新的磁盘版本开始。
          for (const path of changed) {
            for (const name of editorPaths.get(path).same) {
              workspace.session.forgetBase(name);
              removeFileState(name, { removed: untracked.has(path) });
              if (workspaceModelPaths.delete(name)) monaco?.editor.getModel(getWorkspaceModelUri(name))?.dispose();
            }
          }
        }
      } finally {
        for (const lock of locks) releaseExternalWritePath(lock);
      }
    }

    if (changed.size && isCurrentWorkspace(workspace)) {
      onProgress({ phase: "refreshWorkspace", path: "", done: changed.size });
      touchDirtyState();
      for (const tab of [...gitTabs]) {
        if (tab.mode === "worktree" && changed.has(tab.file.path) && untracked.has(tab.file.path)) closeGitTab(tab);
      }
      try {
        if (await refreshTree({ workspace })) {
          const changedEditorPaths = new Set([...changed].flatMap(path => editorPaths.get(path).same));
          await restoreOpenFileViews(openViews.filter(view => changedEditorPaths.has(view.oldPath)), workspace);
        } else if (isCurrentWorkspace(workspace)) problems.push(tr("git.workspaceRefreshFailed"));
      } catch (error) {
        problems.push(tr("git.workspaceRefreshFailed") + " " + gitActionError(error));
      }
    }
    if (problems.length) {
      const completed = changed.size ? tr("git.appliedPaths", { count: changed.size, total: paths.length }) + "\n" + [...changed].join("\n") + "\n" : "";
      throw new Error(completed + problems.join("\n"));
    }
  }, state);
}

function openGitAuthorSettings(field) {
  gitAuthorInvalidField.value = field;
  if (activeView.value !== "settings" || !sidePanelVisible.value) showPanel("settings");
  nextTick(() => (field === "name" ? gitAuthorNameInput : gitAuthorEmailInput).value?.focus());
}

async function commitGitChanges() {
  if (!canWriteGit.value) return;
  const panel = gitPanel.value;
  if (!panel.message.trim() || !panel.worktree.staged.length) return;
  // 浏览器设置只覆盖已填写的项，仓库内的默认值始终留在当前工作区。
  const author = {
    name: settings.git.name.trim() || panel.repositoryAuthor?.name?.trim() || "",
    email: settings.git.email.trim() || panel.repositoryAuthor?.email?.trim() || "",
  };
  if (!author.name || !author.email) {
    openGitAuthorSettings(author.name ? "email" : "name");
    return;
  }
  const committed = await runGitWrite("commit", [], async (_, state, onProgress) => {
    let oid;
    try {
      oid = await panel.repository.commitStaged(state, panel.message, author, { onProgress });
    } catch (error) {
      if (error.gitReason === "invalidAuthor") {
        if (gitPanel.value === panel) openGitAuthorSettings(error.authorField);
        return false;
      }
      if (!error.published) throw error;
      oid = error.result;
      panel.writeError = tr("git." + error.gitReason, { path: error.path });
    }
    panel.message = "";
    if (panel !== gitPanel.value) return;
    if (panel.branchRef === state.head.ref) {
      onProgress({ phase: "refreshHistory" });
      panel.revision = oid;
      panel.baseRef = "";
      await loadGitCommits();
    }
    return oid;
  });
  if (committed && gitPanel.value === panel) {
    setStatus(tr("git.committed", { oid: committed.slice(0, 8) }), "Git");
  }
}

function selectGitBranch(ref) {
  const panel = gitPanel.value;
  if (ref === panel.branchRef && !panel.onlyUnpushed) return;
  panel.onlyUnpushed = false;
  panel.branchRef = ref;
  panel.commits = [];
  panel.revision = "";
  panel.baseRef = "";
  panel.hasMore = false;
  void loadGitCommits();
}

async function loadGitCommits(more = false) {
  const panel = gitPanel.value;
  if (!panel?.branchRef || (more && panel.loadingHistory)) return;
  const request = ++gitLogSerial;
  panel.loadingHistory = true;
  panel.historyError = "";
  try {
    const limit = more ? panel.commits.length + 50 : Math.max(panel.commits.length, 50);
    const result = panel.onlyUnpushed ? panel.sync.unpushed : await panel.repository.listCommits({ ref: panel.branchRef, depth: limit + 1 });
    if (request !== gitLogSerial || gitPanel.value !== panel) return;
    const initialLoad = !panel.commits.length;
    panel.hasMore = result.length > limit;
    panel.commits = result.slice(0, limit);
    if (initialLoad || (panel.revision && !panel.commits.some(item => item.oid === panel.revision))) {
      panel.revision = panel.commits[0]?.oid || "";
      panel.baseRef = "";
    }
  } catch (error) {
    if (request === gitLogSerial) panel.historyError = error.code === "NotFoundError" && error.data?.what === panel.branchRef
      ? tr("git.noHead") : error.message;
  } finally {
    if (request === gitLogSerial) panel.loadingHistory = false;
  }
}

function selectGitCommit(oid, baseRef = "") {
  gitFileMenu.value = null;
  const panel = gitPanel.value;
  panel.revision = panel.revision === oid ? "" : oid;
  panel.baseRef = baseRef;
}

const gitBaseRevision = computed(() => gitPanel.value?.baseRef || selectedGitCommit.value?.commit.parent[0] || "");

watch([() => gitPanel.value?.repository, () => selectedGitCommit.value?.oid, gitBaseRevision],
  async ([repository, revision, baseRef], _, onCleanup) => {
    const panel = gitPanel.value;
    if (!panel) return;
    if (!gitFileMenu.value?.group) gitFileMenu.value = null;
    panel.files = [];
    panel.filesError = "";
    panel.loadingFiles = Boolean(repository && revision);
    if (!panel.loadingFiles) return;
    let current = true;
    onCleanup(() => { current = false; });
    try {
      const rows = await repository.listFiles({ ref: revision, baseRef });
      if (current) panel.files = rows.map(file => gitFileRow({
        ...file, change: !file.before ? "added" : !file.after ? "deleted" : "modified",
      }));
    } catch (error) {
      if (current) panel.filesError = error.message;
    } finally {
      if (current) panel.loadingFiles = false;
    }
  });

function selectGitChange(event, group, file, checkbox = false) {
  const selection = gitSelections[group.mode];
  const additive = checkbox || event.ctrlKey || event.metaKey;
  if (event.shiftKey && selection.anchor) {
    const rows = gitPanel.value.worktree[group.files];
    const from = rows.findIndex(row => row.path === selection.anchor);
    const to = rows.findIndex(row => row.path === file.path);
    if (from >= 0 && to >= 0) {
      if (!event.ctrlKey && !event.metaKey) selection.paths.clear();
      for (const row of rows.slice(Math.min(from, to), Math.max(from, to) + 1)) selection.paths.add(row.path);
      return;
    }
  }
  if (!additive) selection.paths.clear();
  if (additive && selection.paths.has(file.path)) selection.paths.delete(file.path);
  else selection.paths.add(file.path);
  selection.anchor = file.path;
  if (!additive && !event.shiftKey && editor.value) openGitFile(file, group.mode, false);
}

function toggleGitChangeCheckbox(event, group, file) {
  selectGitChange(event, group, file, true);
  // Shift 缩短选区后当前行仍可选中，须纠正浏览器对复选框的自动翻转。
  event.currentTarget.checked = gitSelections[group.mode].paths.has(file.path);
}

function onGitChangeKeydown(event, group, file) {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
    event.preventDefault();
    event.stopPropagation();
    const selection = gitSelections[group.mode];
    for (const row of gitPanel.value.worktree[group.files]) selection.paths.add(row.path);
    selection.anchor ||= file.path;
  } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
    event.preventDefault();
    event.stopPropagation();
    void showGitFileMenu(event, file, group);
  }
}

async function showGitFileMenu(event, file, group) {
  hideAllContextMenus();
  if (!group && (!file.after || !editor.value)) return;
  const row = event.currentTarget;
  const trigger = row.matches("li") ? row.querySelector(".git-file-row") : row;
  const rect = trigger.getBoundingClientRect();
  const pointer = event.type === "contextmenu" && (event.clientX || event.clientY);
  const menu = shallowReactive({ file, group, trigger, x: pointer ? event.clientX : rect.left, y: pointer ? event.clientY : rect.bottom });
  if (group) {
    const selection = gitSelections[group.mode];
    if (!selection.paths.has(file.path)) {
      selection.paths.clear();
      selection.paths.add(file.path);
      selection.anchor = file.path;
    }
    menu.state = gitPanel.value.worktree;
    menu.files = menu.state[group.files].filter(row => selection.paths.has(row.path));
    menu.paths = menu.files.map(row => row.path);
    menu.workspaceFile = menu.paths.length === 1 && group.mode === "worktree";
    menu.canDiscard = group.mode === "worktree" && menu.files.length > 0 &&
      menu.files.every(row => row.change === "modified" || row.change === "untracked");
  }
  gitFileMenu.value = menu;
  if (group?.mode === "staged" && menu.paths.length === 1 && !file.path.includes("\\") && !file.path.includes("\0") &&
      file.path.split("/").every(part => part && ![".", "..", ".git"].includes(part.toLowerCase()))) {
    try { menu.workspaceFile = (await gitPanel.value.disk.stat(file.path)).kind === "file"; }
    catch { menu.workspaceFile = false; }
  }
  await nextTick();
  if (gitFileMenu.value !== menu) return;
  const element = gitMenuElement.value;
  menu.x = Math.max(4, Math.min(menu.x, window.innerWidth - element.offsetWidth - 4));
  menu.y = Math.max(4, Math.min(menu.y, window.innerHeight - element.offsetHeight - 4));
  element.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
}

function onGitMenuKeydown(event) {
  const items = Array.from(gitMenuElement.value.querySelectorAll("button:not(:disabled)"));
  const index = items.indexOf(document.activeElement);
  if (event.key === "Escape") {
    gitFileMenu.value.trigger.focus({ preventScroll: true });
    gitFileMenu.value = null;
  } else if (event.key === "Tab") {
    gitFileMenu.value = null;
    return;
  } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    items[(index + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  } else return;
  event.preventDefault();
  event.stopPropagation();
}

async function runGitChangeAction(kind) {
  const menu = gitFileMenu.value;
  gitFileMenu.value = null;
  if (!menu?.group) return;
  menu.trigger.focus({ preventScroll: true });
  if (kind === "view") return openGitFile(menu.file, menu.group.mode);
  if (kind === "open" && menu.workspaceFile) return openGitWorkingFile(menu.file.path);
  if (kind === "copy") {
    const text = menu.paths.join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setStatus(tr("git.copiedPaths", { count: menu.paths.length }), "Git");
    } catch {
      await showAlert(tr("git.copyPathsManually") + "\n\n" + text, { title: tr("git.copyPaths") });
    }
    return;
  }
  if (kind === menu.group.operation) return writeGitIndex(kind, menu.paths, menu.state);
  if (kind === "discard" && menu.canDiscard) return discardGitChanges(menu.files, menu.state);
}

async function openGitWorkingFile(path) {
  const workspace = captureWorkspace();
  const root = rootHandle.value;
  try {
    const disk = workspace.session.fileSystem;
    const editorPaths = await gitDiskEditorPaths([path], workspace);
    const existing = editorPaths.get(path).same.find(name => openFiles.has(name));
    if (existing) {
      const file = openFiles.get(existing);
      file.closed = false;
      activateFile(file.path);
      return;
    }
    let node = findNodeByPath(tree.value, path);
    if (!node) {
      await refreshTree({ workspace });
      assertCurrentWorkspace(workspace);
      node = findNodeByPath(tree.value, path);
    }
    if (!node) {
      // 找到资源树中的真实拼写后核对句柄，避免把只差大小写的独立文件打开成对方。
      let level = tree.value;
      let matches;
      for (const part of path.split("/")) {
        matches = level.filter(item => foldedGitPath(item.name) === foldedGitPath(part));
        level = matches.flatMap(item => item.children || []);
      }
      const target = await gitWorkingFileHandle(root, path);
      for (const item of matches) {
        if (item.kind === "file" && await disk.isSameFileTarget(item.path, target)) { node = item; break; }
      }
      node ||= await disk.stat(path);
    }
    assertCurrentWorkspace(workspace);
    if (node.kind !== "file") throw new Error(tr("git.notRegular"));
    await openFile(node);
  } catch (error) {
    if (isCurrentWorkspace(workspace)) reportError("error.openFile", error);
  }
}

function openGitFile(file, mode = "changes", focusTab = true) {
  gitFileMenu.value = null;
  const panel = gitPanel.value;
  const revision = mode === "worktree" || mode === "staged" ? "" : panel.revision;
  const baseRef = mode === "changes" ? gitBaseRevision.value : "";
  const id = JSON.stringify([revision, baseRef, file.path, mode]);
  let tab = gitTabs.find(item => item.id === id);
  if (!tab) {
    tab = { id, source: panel, file, revision, baseRef, mode, viewState: null };
    gitTabs.push(tab);
  }
  activateGitTab(tab, focusTab);
}

function gitTabVersions(tab) {
  if (tab.mode === "staged") return (tab.source.worktree?.head.oid ? "HEAD" : tr("git.emptyTree")) + " → " + tr("git.indexLabel");
  if (tab.mode === "worktree") return tab.source.worktree?.index.has(tab.file.path)
    ? tr("git.indexLabel") + " → " + tr("git.diskLabel") : tr("git.diskLabel");
  const revision = tab.revision.slice(0, 8);
  if (tab.mode === "changes") return (tab.baseRef.slice(0, 8) || tr("git.emptyTree")) + " → " + revision;
  if (tab.mode === "snapshot") return revision;
  return revision + " → " + tr(tab.mode === "disk" ? "git.diskLabel" : "git.draftLabel");
}

function activateGitTab(tab, focusTab = true) {
  activePath.value = "";
  activeDiffPath.value = "";
  activeSshTerminalId.value = "";
  activeGitTab.value = tab;
  editor.value?.setModel(null);
  diffEditor.value?.setModel(null);
  setStatus(tab.file.path, tr("git.readOnly"));
  if (window.matchMedia("(max-width: 760px)").matches) sidePanelVisible.value = false;
  else if (!focusTab) return;
  nextTick(() => {
    if (activeGitTab.value !== tab) return;
    const button = editorTabsHost.value?.querySelector(".git-tab.active");
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
}

function closeGitTab(tab) {
  const index = gitTabs.indexOf(tab);
  if (index < 0) return;
  gitTabs.splice(index, 1);
  if (activeGitTab.value !== tab) return;
  const next = gitTabs[index] || gitTabs[index - 1];
  if (next) activateGitTab(next);
  else if (!openFileList.value.length && sshTerminalTabs.value.length) activateSshTerminal(sshTerminalTabs.value.at(-1).configId);
  else activateLastOpenFile();
}

async function decodeGitText(blob) {
  try {
    return await FileUtils.readTextDocument(blob);
  } catch {
    throw new Error(tr("git.notText"));
  }
}

async function readGitEntryText(repository, entry, path) {
  if (!entry) return { content: "" };
  if (entry.type === "commit") return { content: entry.oid };
  return decodeGitText(await repository.readBlob(entry.oid, path));
}

function gitLineEndings(text) {
  const counts = { LF: 0, CRLF: 0, CR: 0 };
  for (const match of text.matchAll(/\r\n|\r|\n/g)) {
    counts[match[0] === "\r\n" ? "CRLF" : match[0] === "\r" ? "CR" : "LF"]++;
  }
  const used = Object.entries(counts).filter(([, count]) => count);
  return used.length === 1 ? used[0][0] : used.map(([name, count]) => name + " × " + count).join(", ");
}

function gitFormatNote(left, right) {
  if (!right) return "";
  const notes = [];
  if (left.content !== right.content) {
    if (!(left.content.includes("\r") || right.content.includes("\r")) ||
        left.content.replace(/\r\n?/g, "\n") !== right.content.replace(/\r\n?/g, "\n")) return "";
    const from = gitLineEndings(left.content);
    const to = gitLineEndings(right.content);
    notes.push(from === to ? tr("git.mixedEol") : tr("git.eolChanged", { from, to }));
  }
  if (left.format && right.format && left.format !== right.format) {
    notes.push(tr("git.encodingChanged", { from: left.format, to: right.format }));
  }
  return notes.join(" · ") || (left.format && right.format ? tr("git.sameText") : "");
}

// 同一分支快进也会改变磁盘内容，所有使用工作区内容的比较都跟随状态快照刷新。
const activeGitWorktree = computed(() => ["worktree", "staged", "disk", "draft"].includes(activeGitTab.value?.mode) ? activeGitTab.value.source.worktree : null);
watch([activeGitTab, activeGitWorktree], async ([tab, worktree], _, onCleanup) => {
  if (!tab) return;
  let current = true;
  let viewer;
  const models = [];
  onCleanup(() => {
    current = false;
    if (viewer) tab.viewState = viewer.saveViewState();
    viewer?.dispose();
    models.forEach(model => model.dispose());
    gitPreviewEditor = null;
  });
  const { source, mode } = tab;
  Object.assign(gitPreview, { loading: true, error: "", versionLabel: "", formatNote: "" });
  try {
    if ((mode === "worktree" || mode === "staged") && !worktree) throw new Error(source.worktreeError || tr("git.loading"));
    const file = mode === "staged" ? worktree.staged.find(row => row.path === tab.file.path) : tab.file;
    if (!file) throw new Error(tr("git.stateChanged"));
    const entry = mode === "worktree" ? worktree?.index.get(file.path) : file.after;
    const committed = await readGitEntryText(source.repository, entry, file.path);
    let left = committed;
    let right;
    if (mode === "changes" || mode === "staged") {
      left = await readGitEntryText(source.repository, file.before, file.path);
      right = committed;
    } else if (mode !== "snapshot") {
      try {
        if (normalizeFilePath(file.path) !== file.path || (entry && ![0o100644, 0o100755].includes(entry.mode))) {
          throw new Error(tr("git.notRegular"));
        }
        const workingText = mode === "draft" ? { content: getGitDraftText(file.path) } : await decodeGitText(await source.disk.readBlob(file.path));
        if (workingText.content == null) throw new Error(tr("git.noDraft"));
        if (entry) right = workingText;
        else left = workingText;
      } catch (error) {
        if (!entry) throw error;
        if (current) {
          gitPreview.error = tr(mode === "worktree" ? "git.indexUnavailable" : "git.unavailable", { reason: error.message });
          gitPreview.versionLabel = mode === "worktree" ? tr("git.indexLabel") : tab.revision.slice(0, 8);
        }
      }
    }
    if (!current) return;
    gitPreview.loading = false;
    gitPreview.formatNote = gitFormatNote(left, right);
    await nextTick();
    if (!current || activeGitTab.value !== tab) return;
    const options = { automaticLayout: true, readOnly: true, domReadOnly: true, originalEditable: false, lineNumbersMinChars: 4,
      fontSize: settings.fontSize, wordWrap: settings.wordWrap ? "on" : "off", minimap: { enabled: settings.minimap },
      scrollBeyondLastLine: false, theme: settings.theme };
    const language = getLanguageId(file.name);
    models.push(monaco.editor.createModel(left.content, language));
    if (right === undefined) {
      viewer = monaco.editor.create(gitPreviewHost.value, { ...options, model: models[0] });
    } else {
      models.push(monaco.editor.createModel(right.content, language));
      viewer = monaco.editor.createDiffEditor(gitPreviewHost.value, { ...options, ignoreTrimWhitespace: false, renderWhitespace: "boundary" });
      viewer.setModel({ original: models[0], modified: models[1] });
    }
    gitPreviewEditor = viewer;
    if (tab.viewState && ("modified" in tab.viewState) === (right !== undefined)) {
      viewer.restoreViewState(tab.viewState);
    } else if (right !== undefined) {
      viewer.revealFirstDiff();
    }
  } catch (error) {
    if (current) { gitPreview.loading = false; gitPreview.error = error.message; }
  }
});

function getGitDraftText(path) {
  const file = openFiles.get(path);
  return file?.dirty && !file.deleted && file.model ? file.model.getValue() : null;
}

async function openFolder() {
  if (!window.showDirectoryPicker) {
    setStatus(tr("error.unsupportedBrowser"), "");
    await showAlert(tr("error.unsupportedBrowser"));
    return;
  }
  try {
    const handle = markRaw(await window.showDirectoryPicker({ mode: "readwrite" }));
    await openLocalWorkspace(handle);
  } catch (error) {
    if (error.name !== "AbortError") reportError("error.openFolder", error);
  }
}

async function toggleRecentFolders(event, area) {
  const previous = recentFolderMenu.value;
  hideAllContextMenus();
  if (previous?.area === area) return;
  const trigger = event.currentTarget;
  const rect = trigger.parentElement.getBoundingClientRect();
  const menu = shallowReactive({ area, trigger, entries: null, x: rect.left, y: rect.bottom + 4 });
  recentFolderMenu.value = menu;
  try {
    menu.entries = await editorDatabase.listRecentWorkspaces();
    await nextTick();
    if (recentFolderMenu.value !== menu) return;
    const element = recentFolderMenuElement.value;
    menu.x = Math.max(4, Math.min(rect.left, window.innerWidth - element.offsetWidth - 4));
    if (menu.y + element.offsetHeight > window.innerHeight) menu.y = Math.max(4, rect.top - element.offsetHeight - 4);
    (element.querySelector("button") || element).focus({ preventScroll: true });
  } catch (error) {
    if (recentFolderMenu.value !== menu) return;
    closeRecentFolders();
    reportError("error.workspaceHistory", error);
  }
}

function closeRecentFolders() {
  recentFolderMenu.value?.trigger.focus({ preventScroll: true });
  recentFolderMenu.value = null;
}

function onRecentFoldersFocusOut(event) {
  if (event.relatedTarget && event.relatedTarget !== recentFolderMenu.value?.trigger && !event.currentTarget.contains(event.relatedTarget)) {
    recentFolderMenu.value = null;
  }
}

async function forgetRecentWorkspace(id) {
  const menu = recentFolderMenu.value;
  try {
    await editorDatabase.removeRecentWorkspace(id);
    if (recentFolderMenu.value !== menu) return;
    menu.entries = menu.entries.filter(entry => entry.id !== id);
    await nextTick();
    if (recentFolderMenu.value === menu) recentFolderMenuElement.value.focus({ preventScroll: true });
  } catch (error) {
    reportError("error.workspaceHistory", error);
  }
}

async function openRecentWorkspace(entry) {
  closeRecentFolders();
  try {
    await openLocalWorkspace(entry.handle, entry.id);
  } catch (error) {
    reportError("error.openRecentWorkspace", error);
  }
}

async function openLocalWorkspace(handle, recentId) {
  const opened = await activateWorkspace(handle, handle.name, "local", recentId);
  if (!opened) return;
  const id = await localWorkspaceId;
  setStatus(tr("status.openedFolder", { name: handle.name }), tr(id.startsWith("local:") ? "status.permissionGranted" : "error.workspaceHistory"));
}

async function rememberLocalWorkspace(handle, recentId) {
  try {
    return "local:" + await editorDatabase.rememberWorkspace(handle, recentId);
  } catch (error) {
    console.warn("Failed to remember workspace", error);
    // 无法持久保存目录身份时，也不能让两个同名目录共用存档。
    return crypto.randomUUID();
  }
}

async function openBrowserFolder() {
  if (!window.isSecureContext || !navigator.storage?.getDirectory) {
    setStatus(tr("error.opfsUnsupported"), "");
    await showAlert(tr("error.opfsUnsupported"));
    return;
  }
  try {
    let persistent = false;
    let persistenceWarning = "";
    try {
      if (typeof navigator.storage.persisted === "function") persistent = await navigator.storage.persisted();
      if (!persistent) {
        if (typeof navigator.storage.persist !== "function") {
          persistenceWarning = "warning.opfsPersistenceUnsupported";
        } else {
          persistent = await navigator.storage.persist();
          if (!persistent) persistenceWarning = "warning.opfsPersistenceDenied";
        }
      }
    } catch {
      persistenceWarning = "warning.opfsPersistenceFailed";
    }
    const handle = markRaw(await navigator.storage.getDirectory());
    await activateWorkspace(handle, "OPFS", "opfs");
    setStatus(tr("status.openedFolder", { name: "OPFS" }), tr(persistent ? "status.browserStoragePersistent" : "status.browserStorage"));
    if (persistenceWarning) await showAlert(tr(persistenceWarning));
  } catch (error) {
    reportError("error.openFolder", error);
  }
}

async function clearBrowserFolder() {
  if (rootKind.value !== "opfs") return;
  if (!window.isSecureContext || !navigator.storage?.getDirectory) {
    setStatus(tr("error.opfsUnsupported"), "");
    await showAlert(tr("error.opfsUnsupported"));
    return;
  }
  if (!await showConfirm(tr("confirm.clearBrowserFolder"), { title: tr("action.clearBrowserFolder"), tone: "danger" })) return;
  try {
    const handle = await navigator.storage.getDirectory();
    const temporaryFileSystem = createFileSystem({
      type: "opfs",
      config: { handle },
      policy: createFileOperationPolicy(),
    });
    const entries = await temporaryFileSystem.list("");
    for (const entry of entries) await temporaryFileSystem.remove(entry.path, { recursive: entry.kind === "directory" });
    if (rootKind.value === "opfs") {
      fileSession.value.revertAll();
      fileSession.value.forgetBase("");
      resetWorkspaceEditorState();
      await refreshTree({ collapseAll: true });
    }
    setStatus(tr("status.browserFolderCleared"), "OPFS");
  } catch (error) {
    reportError("error.clearBrowserFolder", error);
  }
}

async function activateWorkspace(handle, name, kind, recentId) {
  const nextFileSystem = markRaw(createFileSystem({
    type: kind,
    config: { handle },
    policy: createFileOperationPolicy(),
  }));
  const nextSession = markRaw(new FileSession({ fileSystem: nextFileSystem }));
  await nextSession.checkAccess("", { writable: true, request: true });
  // 历史句柄可能指向已移动或删除的目录，先验证再替换当前工作区。
  if (recentId !== undefined) await handle.values().next();
  if (kind === "local" && rootHandle.value) {
    if (rootKind.value === kind && await handle.isSameEntry?.(rootHandle.value)) {
      localWorkspaceId = rememberLocalWorkspace(handle, recentId);
      return true;
    }
    if (hasUnsavedFiles() && !await showConfirm(tr("confirm.switchWorkspace"))) return false;
  }
  cancelRunningSftpTasks();
  workspaceGeneration += 1;
  resetWorkspaceState();
  rootHandle.value = handle;
  rootName.value = name;
  rootKind.value = kind;
  localWorkspaceId = kind === "local" ? rememberLocalWorkspace(handle, recentId) : null;
  fileSession.value = nextSession;
  return refreshTree({ collapseAll: true });
}

function resetWorkspaceEditorState() {
  resetGitPanel();
  resetPreviewState();
  aiCredentialStore.clear();
  diffEditor.value?.setModel(null);
  editor.value?.setModel(null);
  openFiles.forEach((file) => disposeFileModels(file, { force: true }));
  openFiles.clear();
  disposeWorkspaceModels({ force: true });
  diskTree.value = [];
  registerWorkspaceFileActions();
  activePath.value = "";
  activeDiffPath.value = "";
  activeSshTerminalId.value = "";
  collapsedPaths.clear();
  touchDirtyState();
}

function resetWorkspaceState() {
  resetWorkspaceEditorState();
  fileSession.value?.revertAll();
  fileSession.value = null;
}

async function refreshTree(options = {}) {
  const workspace = options.workspace || captureWorkspace();
  const refreshSerial = ++refreshTreeSerial;
  if (!workspace.session || !isCurrentWorkspace(workspace)) return false;
  try {
    const nextDiskTree = await readDirectory("", { count: 0 }, workspace.session.fileSystem);
    const nextAgentsMdContent = await readRootAgentsMdFromDisk(workspace);
    if (!isCurrentWorkspace(workspace) || refreshSerial !== refreshTreeSerial) return false;
    diskTree.value = nextDiskTree;
    if (activeView.value === "git" && gitPanel.value?.repository) void refreshGitWorktree();
    agentsMdContent.value = nextAgentsMdContent;
    pruneWorkspaceModels(nextDiskTree);
    registerWorkspaceFileActions();
    if (options.collapseAll) {
      collapsedPaths.clear();
      collectDirectoryPaths(nextDiskTree).forEach((path) => collapsedPaths.add(path));
    }
    setStatus(tr("status.refreshed", { name: rootName.value }), tr("status.itemCount", { count: countTreeNodes(nextDiskTree) }));
    return true;
  } catch (error) {
    if (isCurrentWorkspace(workspace) && refreshSerial === refreshTreeSerial) reportError("error.refreshTree", error);
    return false;
  }
}

function collectDirectoryPaths(nodes) {
  return nodes.flatMap((node) => node.kind === "directory" ? [node.path, ...collectDirectoryPaths(node.children || [])] : []);
}

function collectFileNodes(nodes, maxItems = Number.POSITIVE_INFINITY) {
  const files = [];
  const visit = (node) => {
    if (files.length >= maxItems) return;
    if (node.kind === "file") {
      files.push(node);
      return;
    }
    (node.children || []).forEach(visit);
  };
  nodes.forEach(visit);
  return files;
}

function handleGlobalCommandPaletteShortcut(event) {
  if (dialogState.visible || browserDialog.visible) return;
  if (event.isComposing) return;
  if (isShortcutEvent(settings.shortcuts.save, event)) {
    event.preventDefault();
    saveActiveFile();
    return;
  }
  if (isShortcutEvent(settings.shortcuts.commandPalette, event)) {
    event.preventDefault();
    openCommandPalette();
    return;
  }
  if ((previewVisible.value || canPreviewActiveFile.value) && isShortcutEvent(settings.shortcuts.preview, event)) {
    event.preventDefault();
    togglePreview();
    return;
  }
  if (isShortcutEvent(settings.shortcuts.search, event)) {
    event.preventDefault();
    showPanel("search");
  }
}

function isShortcutEvent(value, event) {
  const shortcut = String(value || "").trim();
  if (shortcut.split(/\s+/).length > 1) return false;
  const parts = shortcut.split("+").map((part) => part.trim()).filter(Boolean);
  if (!parts.length) return false;
  const key = parts.pop();
  const modifiers = new Set(parts.map((part) => part.toLowerCase()));
  const wantsCtrlCmd = modifiers.has("ctrl") || modifiers.has("cmd") || modifiers.has("meta") || modifiers.has("ctrlcmd");
  const wantsShift = modifiers.has("shift");
  const wantsAlt = modifiers.has("alt") || modifiers.has("option");
  const hasCtrlCmd = event.ctrlKey || event.metaKey;
  return hasCtrlCmd === wantsCtrlCmd
    && event.shiftKey === wantsShift
    && event.altKey === wantsAlt
    && normalizeShortcutKey(event.key) === normalizeShortcutKey(key);
}

function normalizeShortcutKey(key) {
  const value = String(key || "").trim();
  const aliases = { Esc: "Escape", Del: "Delete", Up: "ArrowUp", Down: "ArrowDown", Left: "ArrowLeft", Right: "ArrowRight", Space: " " };
  const normalized = aliases[value] || value;
  return normalized.length === 1 ? normalized.toLowerCase() : normalized.toLowerCase().replace(/^arrow/, "");
}

function openCommandPalette() {
  registerWorkspaceFileActions();
  let targetEditor = activeDiffPath.value ? diffEditor.value?.getModifiedEditor() : editor.value;
  if (activeGitTab.value) targetEditor = gitPreviewEditor?.getModifiedEditor?.() || gitPreviewEditor;
  const action = targetEditor?.getAction("editor.action.quickCommand");
  targetEditor?.focus?.();
  action?.run();
}

async function runGlobalSearch() {
  const query = searchQuery.value.trim();
  if (!query || searchBusy.value || !rootHandle.value) return;
  const requestId = ++searchSerial;
  searchBusy.value = true;
  searchSearched.value = true;
  searchResults.value = [];
  try {
    if (!editor.value) await editorReady;
    const fileNodes = collectFileNodes(tree.value, WORKSPACE_SEARCH_FILE_LIMIT);
    const groupedResults = [];
    let totalMatches = 0;
    for (const node of fileNodes) {
      if (requestId !== searchSerial || totalMatches >= WORKSPACE_SEARCH_RESULT_LIMIT) break;
      const content = await readWorkspaceTextForNode(node);
      if (content === null) continue;
      const remaining = WORKSPACE_SEARCH_RESULT_LIMIT - totalMatches;
      const matches = findPlainTextMatches(content, query, searchMatchCase.value, remaining);
      if (!matches.length) continue;
      totalMatches += matches.length;
      groupedResults.push({ path: node.path, name: node.name, matches });
      searchResults.value = groupedResults.slice();
    }
    if (requestId === searchSerial) setStatus(tr("search.results", { count: totalMatches }), query);
  } finally {
    if (requestId === searchSerial) searchBusy.value = false;
  }
}

async function readWorkspaceTextForNode(node, token) {
  if (token?.isCancellationRequested || !node || node.kind !== "file") return null;
  const workspace = captureWorkspace();
  if (!isCurrentWorkspace(workspace) || isExternalWritePath(node.path, workspace.generation)) return null;
  try {
    const content = await readSearchText(workspace, node);
    if (token?.isCancellationRequested || !isCurrentWorkspace(workspace) || isExternalWritePath(node.path, workspace.generation)) return null;
    return content;
  } catch {
    return null;
  }
}

// 搜索只读取当前正文，避免为每个扫描到的文件创建并保留 Monaco 模型。
async function readSearchText(workspace, node) {
  const file = openFiles.get(node.path);
  if (file) {
    if (file.deleted || file.fileType === "image") return null;
    if (file.textReadError) throw file.textReadError;
    if (!isTextFileState(file)) return null;
    assertOpenFileMemoryRead(file);
    return file.model.getValue();
  }
  if (isImageEntry(node)) return null;
  return (await readWorkspaceDocument(workspace, node)).content;
}

function findPlainTextMatches(content, query, matchCase, limit) {
  const source = matchCase ? content : content.toLowerCase();
  const target = matchCase ? query : query.toLowerCase();
  if (!target || limit <= 0) return [];
  const lineStarts = [0];
  const newlinePattern = /\r\n|\r|\n/g;
  let newlineMatch;
  while ((newlineMatch = newlinePattern.exec(content))) lineStarts.push(newlineMatch.index + newlineMatch[0].length);
  const positionAt = (offset) => {
    let low = 0;
    let high = lineStarts.length;
    while (low + 1 < high) {
      const middle = (low + high) >> 1;
      if (lineStarts[middle] <= offset) low = middle;
      else high = middle;
    }
    return { lineNumber: low + 1, column: offset - lineStarts[low] + 1 };
  };
  const matches = [];
  let searchOffset = 0;
  while (matches.length < limit) {
    const startOffset = source.indexOf(target, searchOffset);
    if (startOffset < 0) break;
    const endOffset = startOffset + target.length;
    const start = positionAt(startOffset);
    const end = positionAt(endOffset);
    const nextLineStart = lineStarts[start.lineNumber] ?? content.length;
    let lineEnd = nextLineStart;
    while (lineEnd > lineStarts[start.lineNumber - 1] && /[\r\n]/.test(content[lineEnd - 1])) lineEnd -= 1;
    matches.push({
      lineNumber: start.lineNumber,
      column: start.column,
      range: new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column),
      startIndex: start.column - 1,
      endIndex: start.lineNumber === end.lineNumber ? end.column - 1 : lineEnd - lineStarts[start.lineNumber - 1],
      lineText: content.slice(lineStarts[start.lineNumber - 1], lineEnd),
    });
    searchOffset = Math.max(endOffset, startOffset + 1);
  }
  return matches;
}

function clearSearchResults() {
  searchSerial += 1;
  searchQuery.value = "";
  searchResults.value = [];
  searchBusy.value = false;
  searchSearched.value = false;
}

function getSearchMatchSegments(match) {
  const line = match?.lineText || "";
  const start = Math.max(0, Math.min(match?.startIndex ?? 0, line.length));
  const end = Math.max(start, Math.min(match?.endIndex ?? start, line.length));
  if (start === end) return [{ text: line.trim() || line, match: false }];
  return [
    { text: line.slice(0, start), match: false },
    { text: line.slice(start, end), match: true },
    { text: line.slice(end), match: false },
  ].filter((segment) => segment.text);
}

async function replaceAllSearchResults() {
  if (searchBusy.value || !searchResults.value.length) return;
  const results = searchResults.value.map((result) => ({ ...result, matches: result.matches.slice() }));
  const replacement = searchReplaceText.value;
  let replacedCount = 0;
  for (const result of results) {
    const file = await ensureFileState(result.path, { closed: true });
    if (!file || file.deleted) continue;
    const edits = result.matches
      .slice()
      .sort((a, b) => b.range.startLineNumber - a.range.startLineNumber || b.range.startColumn - a.range.startColumn)
      .map((match) => ({ range: match.range, text: replacement }));
    if (!edits.length) continue;
    let content = file.model.getValue();
    edits.forEach((edit) => {
      const start = file.model.getOffsetAt(edit.range.getStartPosition());
      const end = file.model.getOffsetAt(edit.range.getEndPosition());
      content = `${content.slice(0, start)}${edit.text}${content.slice(end)}`;
    });
    await replaceTextFileContent(file, content);
    replacedCount += edits.length;
  }
  setStatus(tr("search.replaced", { count: replacedCount }), searchQuery.value.trim());
  await runGlobalSearch();
}

async function openSearchResult(result, match) {
  const file = await openFileByPath(result.path);
  if (!file || !match?.range) return;
  await nextTick();
  editor.value?.setSelection(match.range);
  editor.value?.revealRangeInCenter(match.range);
  editor.value?.focus();
}

function registerWorkspaceFileActions() {
  if (!editor.value) {
    workspaceFileActionDisposables.splice(0).forEach((disposable) => disposable.dispose());
    workspaceFileActionKey = "";
    return;
  }
  const targetEditors = [editor.value, diffEditor.value?.getOriginalEditor(), diffEditor.value?.getModifiedEditor()].filter(Boolean);
  const fileNodes = collectFileNodes(tree.value, WORKSPACE_FILE_ACTION_LIMIT);
  const nextKey = fileNodes.map((node) => node.path).join("\0");
  if (nextKey === workspaceFileActionKey && workspaceFileActionDisposables.length) return;
  workspaceFileActionDisposables.splice(0).forEach((disposable) => disposable.dispose());
  workspaceFileActionKey = nextKey;
  fileNodes.forEach((node, nodeIndex) => {
    targetEditors.forEach((targetEditor, editorIndex) => {
      workspaceFileActionDisposables.push(targetEditor.addAction({
        id: `browser-editor-open-file-${editorIndex}-${nodeIndex}-${hashWorkspacePath(node.path)}`,
        label: `Open File: ${node.path}`,
        run: () => openFileByPath(node.path),
      }));
    });
  });
}

function hashWorkspacePath(path) {
  let hash = 0;
  for (let index = 0; index < path.length; index += 1) hash = ((hash << 5) - hash + path.charCodeAt(index)) | 0;
  return Math.abs(hash).toString(36);
}

async function openFileByPath(path) {
  const normalized = normalizeWorkspacePath(path);
  const existing = openFiles.get(normalized);
  if (existing) {
    existing.closed = false;
    activateFile(existing.path);
    return existing;
  }
  const node = findNodeByPath(tree.value, normalized);
  if (node?.kind === "file") return openFile(node);
  return null;
}

function getWorkspaceModelUri(path) {
  return monaco.Uri.parse(`file:///${encodeURI(path)}`);
}

function getOriginalModelUri(path) {
  return monaco.Uri.parse(`inmemory://original/${encodeURIComponent(path)}`);
}

function getPreviewModelUri(path) {
  return monaco.Uri.parse(`inmemory://preview/${encodeURIComponent(path)}`);
}

function getWorkspacePathFromModel(model) {
  return getWorkspacePathFromUri(model?.uri);
}

function getWorkspacePathFromUri(uri) {
  if (uri?.scheme !== "file") return "";
  return decodeURI(uri.path.replace(/^\/+/, ""));
}

function registerWorkspaceEditorOpener() {
  editorOpenerDisposable?.dispose();
  editorOpenerDisposable = monaco.editor.registerEditorOpener({
    async openCodeEditor(_source, resource, selectionOrPosition) {
      const path = getWorkspacePathFromUri(resource);
      if (!path) return false;
      const file = await openFileByPath(path);
      if (!file) return false;
      if (!isTextFileState(file)) return true;
      await nextTick();
      const targetEditor = editor.value;
      if (!targetEditor || targetEditor.getModel() !== file.model) return false;
      revealEditorLocation(targetEditor, selectionOrPosition);
      return true;
    },
  });
}

function revealEditorLocation(targetEditor, selectionOrPosition) {
  if (monaco.Range.isIRange(selectionOrPosition)) {
    targetEditor.setSelection(selectionOrPosition);
    targetEditor.revealRangeInCenter(selectionOrPosition);
  } else if (monaco.Position.isIPosition(selectionOrPosition)) {
    targetEditor.setPosition(selectionOrPosition);
    targetEditor.revealPositionInCenter(selectionOrPosition);
  }
  targetEditor.focus();
}

function getOrCreateWorkspaceModel(content, monacoLanguage, path, syncContent = false) {
  const uri = getWorkspaceModelUri(path);
  const existing = monaco.editor.getModel(uri);
  if (existing) {
    if (existing.getLanguageId() !== monacoLanguage) monaco.editor.setModelLanguage(existing, monacoLanguage);
    if (syncContent && existing.getValue() !== content) existing.setValue(content);
    return markRaw(existing);
  }
  return markRaw(monaco.editor.createModel(content, monacoLanguage, uri));
}

function createOriginalModel(content, monacoLanguage, path) {
  return markRaw(monaco.editor.createModel(content, monacoLanguage, getOriginalModelUri(path)));
}

function ensureOriginalModel(file) {
  if (!isTextFileState(file)) return null;
  if (!file.originalModel || file.originalModel.isDisposed()) {
    file.originalModel = createOriginalModel(file.savedValue, file.monacoLanguage, file.path);
  }
  return file.originalModel;
}

function getOrCreatePreviewModel(content, path) {
  const uri = getPreviewModelUri(path);
  const existing = monaco.editor.getModel(uri);
  if (existing) {
    if (existing.getValue() !== content) existing.setValue(content);
    return markRaw(existing);
  }
  return markRaw(monaco.editor.createModel(content, "plaintext", uri));
}

function pruneWorkspaceModels(nodes) {
  const existingPaths = new Set(collectFileNodes(nodes, Number.POSITIVE_INFINITY).map((node) => node.path));
  Array.from(workspaceModelPaths).forEach((path) => {
    if (existingPaths.has(path) || openFiles.has(path)) return;
    monaco.editor.getModel(getWorkspaceModelUri(path))?.dispose();
    workspaceModelPaths.delete(path);
  });
}

function disposeWorkspaceModels({ force = false } = {}) {
  Array.from(workspaceModelPaths).forEach((path) => {
    if (!force && openFiles.has(path)) return;
    monaco.editor.getModel(getWorkspaceModelUri(path))?.dispose();
    workspaceModelPaths.delete(path);
  });
}

function cloneTreeDirectories(nodes) {
  return nodes.map((node) => node.kind === "directory"
    ? { ...node, children: cloneTreeDirectories(node.children) }
    : node);
}

function upsertPendingFileNode(nodes, file) {
  const parts = file.path.split("/");
  const name = parts.pop();
  let current = nodes;
  let basePath = "";
  for (const part of parts) {
    const path = basePath ? `${basePath}/${part}` : part;
    let directory = current.find((node) => node.path === path && node.kind === "directory");
    if (!directory) {
      directory = { name: part, path, parentPath: basePath, kind: "directory", size: 0, mimeType: null, version: null, children: [] };
      current.push(directory);
    }
    current = directory.children;
    basePath = path;
  }
  const index = current.findIndex((node) => node.path === file.path);
  // 内容变化不会重建目录，暂存文件的元数据按需从当前文件读取。
  const pendingNode = {
    name, path: file.path, parentPath: parts.join("/"), kind: "file", children: [],
    get size() { return file.size || 0; },
    get mimeType() { return file.mimeType || getMimeType(file.path); },
    get version() { return file.version ?? null; },
  };
  if (index !== -1) current[index] = pendingNode;
  else current.push(pendingNode);
}

function sortTreeNodes(nodes, collator) {
  nodes.sort((a, b) => a.kind !== b.kind ? (a.kind === "directory" ? -1 : 1) : collator.compare(a.name, b.name));
  nodes.forEach((node) => { if (node.children?.length) sortTreeNodes(node.children, collator); });
}

async function readDirectory(basePath, state = { count: 0 }, sourceFileSystem = fileSession.value.fileSystem) {
  const nodes = [];
  const entries = await sourceFileSystem.list(basePath);
  for (const entry of entries) {
    if (shouldHideName(entry.name)) continue;
    state.count += 1;
    if (state.count > sourceFileSystem.policy.maxWalkEntries) break;
    const node = {
      name: entry.name,
      path: entry.path,
      parentPath: basePath,
      kind: entry.kind,
      size: Number(entry.size) || 0,
      mimeType: entry.mimeType || null,
      version: entry.version ?? null,
      children: [],
    };
    if (entry.kind === "directory") node.children = await readDirectory(entry.path, state, sourceFileSystem);
    nodes.push(node);
  }
  return nodes;
}

async function openFile(node) {
  const workspace = captureWorkspace();
  try {
    // 文件树可能先于 Monaco 就绪。
    if (!editor.value) await editorReady;
    if (!isCurrentWorkspace(workspace)) return null;
    const file = await ensureAnyFileState(node.path, { closed: false, workspace, node });
    if (!isCurrentWorkspace(workspace)) return null;
    file.closed = false;
    activateFile(file.path);
    const detail = file.fileType === "image"
      ? `${tr("imagePreview.type")} | ${FileUtils.formatFileSize(file.size)}`
      : file.fileType === "unsupported"
        ? `${tr("unsupportedFile.type")} | ${FileUtils.formatFileSize(file.size)}`
        : getLanguageLabel(file.language);
    setStatus(tr("status.openedFile", { name: file.name }), detail);
    return file;
  } catch (error) {
    if (isCurrentWorkspace(workspace)) reportError("error.openFile", error);
    return null;
  }
}

function createImageFileState(node, file, options = {}) {
  const blob = markRaw(file);
  const fileState = { name: node.name, path: node.path, fileType: "image", blob, savedBlob: blob, objectUrl: URL.createObjectURL(blob), size: blob.size, mimeType: blob.type || node.mimeType || FileUtils.getImageMimeType(node.name), dirty: false, closed: options.closed ?? true, language: "plaintext", monacoLanguage: "plaintext", isNew: false, persisted: true, deleted: false, version: node.version };
  fileState.model = getOrCreatePreviewModel(getReadonlyPreviewContent(fileState), node.path);
  openFiles.set(node.path, fileState);
  touchDirtyState();
  return fileState;
}

function getActiveImageBlob(file) {
  return file?.fileType === "image" ? file.blob || null : null;
}

function getActiveBlobFile(file) {
  return file?.blob instanceof Blob ? file.blob : null;
}

function setImageFileBlob(file, blob) {
  if (file?.fileType !== "image" || !(blob instanceof Blob)) throw new Error("Image data is not a Blob");
  if (file.objectUrl) URL.revokeObjectURL(file.objectUrl);
  file.blob = markRaw(blob);
  file.objectUrl = URL.createObjectURL(blob);
  file.size = blob.size;
  file.mimeType = blob.type || FileUtils.getImageMimeType(file.name);
  refreshReadonlyPreviewModel(file);
}

function setBinaryFileBlob(file, blob) {
  if (file?.fileType !== "unsupported" || !(blob instanceof Blob)) throw new Error("Binary data is not a Blob");
  file.blob = markRaw(blob);
  file.size = blob.size;
  file.mimeType = blob.type || getMimeType(file.name);
  refreshReadonlyPreviewModel(file);
}

async function stageImageFileBlob(file, blob, options = {}) {
  const workspace = options.workspace || captureWorkspace();
  assertCurrentWorkspace(workspace);
  workspace.session.fileSystem.policy.assertMemoryWrite(file.path, blob.size);
  await queueFileStage(file, (session) => session.stageBlob(file.path, blob, {
    mimeType: blob.type || file.mimeType,
    createOnly: options.createOnly === true,
  }), workspace);
  assertCurrentWorkspace(workspace);
  setImageFileBlob(file, blob);
  file.deleted = false;
  updateDirtyState(file);
}

async function stageBinaryFileBlob(file, blob, options = {}) {
  const workspace = options.workspace || captureWorkspace();
  assertCurrentWorkspace(workspace);
  workspace.session.fileSystem.policy.assertMemoryWrite(file.path, blob.size);
  await queueFileStage(file, (session) => session.stageBlob(file.path, blob, {
    mimeType: blob.type || file.mimeType,
    createOnly: options.createOnly === true,
  }), workspace);
  assertCurrentWorkspace(workspace);
  setBinaryFileBlob(file, blob);
  file.deleted = false;
  updateDirtyState(file);
}

function createUnsupportedFileState(node, options, textReadError) {
  const fileState = { name: node.name, path: node.path, fileType: "unsupported", textReadError, size: node.size, mimeType: node.mimeType, dirty: false, closed: options.closed ?? true, language: "plaintext", monacoLanguage: "plaintext", isNew: false, persisted: true, deleted: false, version: node.version };
  fileState.model = getOrCreatePreviewModel(getReadonlyPreviewContent(fileState), node.path);
  openFiles.set(node.path, fileState);
  touchDirtyState();
  return fileState;
}

function createBinaryFileState(node, blob, options = {}) {
  const binaryBlob = markRaw(blob);
  const fileState = { name: node.name, path: node.path, fileType: "unsupported", blob: binaryBlob, savedBlob: binaryBlob, size: binaryBlob.size, mimeType: binaryBlob.type || node.mimeType || getMimeType(node.path), dirty: false, closed: options.closed ?? true, language: "plaintext", monacoLanguage: "plaintext", isNew: false, persisted: true, deleted: false, version: node.version };
  fileState.model = getOrCreatePreviewModel(getReadonlyPreviewContent(fileState), node.path);
  openFiles.set(node.path, fileState);
  touchDirtyState();
  return fileState;
}

function unsupportedFileDescription(file) {
  if (file.textReadError?.code === FileTooLargeError.code) return formatFileOperationError(file.textReadError);
  return tr(file.textReadError?.code === "UNSUPPORTED_ENCODING" ? "unsupportedFile.encoding" : "unsupportedFile.description");
}

function getReadonlyPreviewContent(file) {
  const title = file.fileType === "image" ? tr("imagePreview.type") : tr("unsupportedFile.title");
  return [
    title,
    "",
    file.fileType === "image" ? tr("imagePreview.aria") : unsupportedFileDescription(file),
    "",
    `Path: ${file.path}`,
    `Size: ${FileUtils.formatFileSize(file.size)}`,
    file.mimeType ? `MIME: ${file.mimeType}` : "",
    file.deleted ? `Status: ${tr("changes.deleted")}` : "",
  ].filter(Boolean).join("\n");
}

function refreshReadonlyPreviewModel(file) {
  if (!file?.model || file.fileType === "text") return;
  const content = getReadonlyPreviewContent(file);
  if (file.model.getValue() !== content) file.model.setValue(content);
}

function activateFile(path) {
  const file = openFiles.get(path);
  if (!file) return;
  activeGitTab.value = null;
  activeSshTerminalId.value = "";
  file.closed = false;
  openFiles.set(path, file);
  touchDirtyState();
  if (file.deleted) {
    activateDiff(path);
    return;
  }
  activeDiffPath.value = "";
  diffEditor.value?.setModel(null);
  activePath.value = path;
  if (file.fileType === "image") {
    activateReadonlyPreviewEditor(file);
    setStatus(path, `${tr("imagePreview.type")} | ${FileUtils.formatFileSize(file.size)}`);
    return;
  }
  if (file.fileType === "unsupported") {
    activateReadonlyPreviewEditor(file);
    setStatus(path, `${tr("unsupportedFile.type")} | ${FileUtils.formatFileSize(file.size)}`);
    return;
  }
  editor.value.updateOptions({ readOnly: false });
  editor.value.setModel(file.model);
  editor.value.focus();
  setStatus(path, `${getLanguageLabel(file.language)} | ${file.dirty ? tr("status.unsaved") : tr("status.saved")}`);
}

function activateReadonlyPreviewEditor(file) {
  refreshReadonlyPreviewModel(file);
  editor.value.updateOptions({ readOnly: true });
  editor.value.setModel(file.model);
  nextTick(() => editor.value?.focus());
}

function focusActivePreviewEditor() {
  if (activeFile.value?.model || activeDiffFile.value?.model) editor.value?.focus();
}

function activateDiff(path) {
  const file = openFiles.get(path);
  if (!file) return;
  activeGitTab.value = null;
  file.closed = false;
  openFiles.set(path, file);
  touchDirtyState();
  activeSshTerminalId.value = "";
  activePath.value = path;
  activeDiffPath.value = path;
  if (!isTextFileState(file)) {
    diffEditor.value?.setModel(null);
    activateReadonlyPreviewEditor(file);
    setStatus(tr("status.diff", { path }), file.deleted ? tr("changes.deleted") : tr("status.unsaved"));
    return;
  }
  diffEditor.value.setModel({ original: ensureOriginalModel(file), modified: file.model });
  nextTick(() => diffEditor.value?.layout());
  setStatus(tr("status.diff", { path }), file.deleted ? tr("changes.deleted") : `${getLanguageLabel(file.language)} | ${file.dirty ? tr("status.unsaved") : tr("status.saved")}`);
}

function closeFile(path) {
  const file = openFiles.get(path);
  if (!file) return;
  closePreview(path);
  if (file.dirty) {
    file.closed = true;
    openFiles.set(path, file);
    touchDirtyState();
  } else {
    disposeFileModels(file);
    openFiles.delete(path);
  }
  if (activePath.value === path) {
    activateLastOpenFile(path);
  }
}

function activateLastOpenFile(excludedPath = "") {
  const wasViewingGit = Boolean(activeGitTab.value);
  activeGitTab.value = null;
  const nextPath = Array.from(openFiles.values()).filter((file) => !file.closed && file.path !== excludedPath).map((file) => file.path).at(-1) || "";
  activeSshTerminalId.value = "";
  activePath.value = "";
  activeDiffPath.value = "";
  diffEditor.value?.setModel(null);
  if (nextPath) {
    activateFile(nextPath);
  } else if (gitTabs.length) {
    activateGitTab(gitTabs.at(-1));
  } else {
    if (wasViewingGit) setStatus(tr("status.ready"), "");
    editor.value.updateOptions({ readOnly: false });
    editor.value.setModel(null);
  }
}

function removeFileState(path, { removed = false, notifyPreview = true } = {}) {
  const file = openFiles.get(path);
  if (!file) return;
  if (removed) resetPreviewState(path);
  else closePreview(path);
  disposeFileModels(file, { force: true });
  openFiles.delete(path);
  if (notifyPreview && (removed || file.isNew || file.dirty)) notifyPreviewFileChanged(path);
  removeAiTouchedPath(path);
  selectedChangePaths.delete(path);
  if (activePath.value === path) activateLastOpenFile(path);
}

async function saveActiveFile() {
  const file = activeFile.value;
  if (!file) return;
  try {
    await saveFile(file);
  } catch (error) {
    reportError("error.saveFile", error);
  }
}

async function saveFile(file, options = {}) {
  const refresh = options.refresh ?? true;
  const updateStatus = options.status ?? true;
  await awaitLatestStage(file);
  if (isExternalWritePath(file.path)) throw new Error(tr("git.diskActionBusy", { path: file.path }));
  if (!file.deleted && !isTextFileState(file) && !getActiveBlobFile(file)) {
    if (updateStatus) setStatus(tr("error.unsupportedFile"), file.path);
    return false;
  }
  const committedChange = fileSession.value.getChange(file.path);
  let result;
  try {
    result = await fileSession.value.commit(file.path);
  } catch (error) {
    if (error?.code === FileConflictError.code) {
      try {
        await refreshConflictedFileBase(file);
      } catch (refreshError) {
        console.error("Failed to refresh conflicted file base", refreshError);
      }
    }
    throw error;
  }
  const hasPendingChange = fileSession.value.hasChange(file.path);
  if (file.deleted) {
    const path = file.path;
    removeFileState(path, { removed: true, notifyPreview: false });
    touchDirtyState();
    if (refresh) await refreshTree();
    if (updateStatus) setStatus(tr("status.deleted", { path }), new Date().toLocaleTimeString(getCurrentLocale()));
    return true;
  }
  if (getActiveBlobFile(file)) {
    file.savedBlob = committedChange?.dataType === "blob" ? committedChange.value : getActiveBlobFile(file);
  } else {
    if (committedChange?.dataType === "text") {
      file.bom = committedChange.value.startsWith("\uFEFF");
      file.savedValue = file.bom ? committedChange.value.slice(1) : committedChange.value;
    } else {
      file.savedValue = file.model.getValue();
    }
    if (!hasPendingChange) {
      file.lastLegalValue = file.savedValue;
      file.lastStagedValue = file.savedValue;
    }
    file.originalModel?.setValue(file.savedValue);
  }
  file.isNew = false;
  file.persisted = true;
  file.version = result?.version ?? file.version;
  // 保存只改变落盘状态。等文件树刷新后统一检查，避免新文件在旧树中被误判为缺失。
  updateDirtyState(file, { notifyPreview: false });
  if (refresh) await refreshTree();
  // 刷新期间还原或删除文件可能已经替换模型，旧的保存任务不得重新登记旧标签。
  if (openFiles.get(file.path) !== file) return true;
  if (file.closed && !file.dirty) {
    removeFileState(file.path);
  } else {
    openFiles.set(file.path, file);
  }
  if (!file.dirty) selectedChangePaths.delete(file.path);
  touchDirtyState();
  if (updateStatus) setStatus(tr("status.savedFile", { name: file.name }), file.dirty ? tr("status.unsaved") : new Date().toLocaleTimeString(getCurrentLocale()));
  return true;
}

async function refreshConflictedFileBase(file) {
  const activeSession = fileSession.value;
  let baseEntry = null;
  let latestValue = null;
  let missing = false;
  try {
    const opened = await activeSession.openRead(file.path, { view: "base" });
    activeSession.policy.assertMemoryRead(file.path, opened.size);
    const blob = opened.blob || await FileUtils.streamToBlob(opened.stream);
    activeSession.policy.assertMemoryRead(file.path, blob.size);
    baseEntry = opened;
    latestValue = isTextFileState(file)
      ? await FileUtils.readTextDocument(blob, { utf8Only: true })
      : blob;
  } catch (error) {
    if (error?.code !== "FILE_NOT_FOUND") throw error;
    missing = true;
  }

  const refreshedChange = await activeSession.refreshChangeBase(file.path, { baseEntry: missing ? null : baseEntry });
  if (activeSession !== fileSession.value) return;
  if (missing) {
    file.isNew = true;
    file.persisted = false;
    file.version = null;
    if (isTextFileState(file)) {
      file.savedValue = "";
      file.originalModel?.setValue("");
    } else if (getActiveBlobFile(file)) {
      file.savedBlob = null;
    }
  } else {
    file.isNew = false;
    file.persisted = true;
    file.version = refreshedChange?.baseVersion ?? baseEntry?.version ?? file.version;
    if (isTextFileState(file)) {
      file.savedValue = latestValue.content;
      file.bom = Boolean(latestValue.bom);
      file.originalModel?.setValue(latestValue.content);
    } else if (getActiveBlobFile(file)) {
      file.savedBlob = markRaw(latestValue);
    }
  }
  updateDirtyState(file);
}

function changeActiveLanguage() {
  if (!activeTextFile.value) return;
  activeFile.value.monacoLanguage = getMonacoLanguageId(activeFile.value.language);
  monaco.editor.setModelLanguage(activeFile.value.model, activeFile.value.monacoLanguage);
  if (activeFile.value.originalModel) monaco.editor.setModelLanguage(activeFile.value.originalModel, activeFile.value.monacoLanguage);
  notifyPreviewFileChanged(activeFile.value.path);
  if (previewOwnerPath.value === activeFile.value.path) {
    const type = getPreviewType(activeFile.value);
    if (type) {
      previewType.value = type;
    } else {
      closePreview();
    }
  }
  setStatus(activeFile.value.path, `${getLanguageLabel(activeFile.value.language)} | ${activeFile.value.dirty ? tr("status.unsaved") : tr("status.saved")}`);
}

function updateDirtyState(file, { notifyPreview = true } = {}) {
  const blobChanged = Boolean(getActiveBlobFile(file)) && file.blob !== file.savedBlob;
  if (isTextFileState(file)) file.size = fileSession.value.fileSystem.policy.getTextSize(file.model.getValue());
  file.dirty = Boolean(file.isNew || file.deleted || blobChanged) || (isTextFileState(file) && file.model.getValue() !== file.savedValue);
  openFiles.set(file.path, file);
  if (notifyPreview) notifyPreviewFileChanged(file.path);
  touchDirtyState();
}

function stageEditorText(file, value) {
  return queueFileStage(file, (session) => !file.isNew && value === file.savedValue
    ? session.revert(file.path)
    : session.stageText(file.path, file.bom ? "\uFEFF" + value : value, { mimeType: file.mimeType || getMimeType(file.path, "text/plain;charset=utf-8") }));
}

function attachTextModelListener(file) {
  file.modelContentDisposable = file.model.onDidChangeContent(() => {
    if (file.suppressStage || file.deleted) return;
    if (isExternalWritePath(file.path)) {
      restoreLastLegalText(file);
      reportFileOperationError(new Error(`File operation is already in progress: ${file.path}`));
      return;
    }
    const value = file.model.getValue();
    try {
      fileSession.value.fileSystem.policy.assertMemoryWrite(file.path, fileSession.value.fileSystem.policy.getTextSize(value));
    } catch (error) {
      restoreLastLegalText(file);
      reportFileOperationError(error);
      return;
    }
    file.lastLegalValue = value;
    const stage = stageEditorText(file, value);
    stage.catch(() => {
      if (file.model.getValue() !== value) return;
      file.lastLegalValue = file.lastStagedValue ?? file.savedValue;
      restoreLastLegalText(file);
      if (file.stagePromise === stage) {
        file.stagePromise = Promise.resolve();
        file.stageError = null;
      }
    });
    stage.then(() => { file.lastStagedValue = value; }, () => {});
    updateDirtyState(file);
  });
}

function restoreLastLegalText(file) {
  file.suppressStage = true;
  try {
    file.model.setValue(file.lastLegalValue ?? file.savedValue ?? "");
  } finally {
    file.suppressStage = false;
  }
  updateDirtyState(file);
}

function queueFileStage(file, operation, workspace = captureWorkspace()) {
  if (isExternalWritePath(file.path, workspace.generation)) {
    const error = new Error(`File operation is already in progress: ${file.path}`);
    if (isCurrentWorkspace(workspace)) reportFileOperationError(error);
    return Promise.reject(error);
  }
  const activeSession = workspace.session;
  const previous = file.stagePromise || Promise.resolve();
  const promise = previous.catch(() => {}).then(() => {
    if (!activeSession || !isCurrentWorkspace(workspace)) throw new Error("Workspace session changed");
    return operation(activeSession);
  });
  file.stagePromise = promise;
  promise.catch((error) => {
    file.stageError = error;
    if (isCurrentWorkspace(workspace)) reportFileOperationError(error);
  });
  promise.then(() => {
    if (file.stagePromise === promise) file.stageError = null;
  }, () => {});
  return promise;
}

function captureWorkspace() {
  return {
    generation: workspaceGeneration,
    session: fileSession.value,
  };
}

function isCurrentWorkspace(workspace) {
  return workspace?.generation === workspaceGeneration
    && workspace.session === fileSession.value;
}

function assertCurrentWorkspace(workspace) {
  if (isCurrentWorkspace(workspace)) return;
  const error = new Error("Workspace session changed");
  error.name = "AbortError";
  throw error;
}

function getExternalWriteKey(path, generation = workspaceGeneration) {
  return `${generation}:${path}`;
}

function isExternalWritePath(path, generation = workspaceGeneration) {
  let candidate = normalizeFilePath(path);
  while (true) {
    if (externalWritePaths.has(getExternalWriteKey(candidate, generation))) return true;
    if (!candidate) return false;
    candidate = getParentFilePath(candidate);
  }
}

function hasExternalWriteUnder(path, generation = workspaceGeneration) {
  const normalizedPath = normalizeFilePath(path);
  const keyPrefix = `${generation}:`;
  for (const key of externalWritePaths.keys()) {
    if (!key.startsWith(keyPrefix)) continue;
    if (isPathUnder(key.slice(keyPrefix.length), normalizedPath)) return true;
  }
  return false;
}

function acquireExternalWritePath(path, generation = workspaceGeneration) {
  const key = getExternalWriteKey(normalizeFilePath(path), generation);
  externalWritePaths.set(key, (externalWritePaths.get(key) || 0) + 1);
  return key;
}

function releaseExternalWritePath(key) {
  const count = externalWritePaths.get(key) || 0;
  if (count <= 1) externalWritePaths.delete(key);
  else externalWritePaths.set(key, count - 1);
}

async function trackFileLoad(workspace, path, operation) {
  const record = {
    generation: workspace.generation,
    path: normalizeFilePath(path),
    promise: null,
  };
  record.promise = Promise.resolve().then(operation);
  pendingFileLoads.add(record);
  try {
    return await record.promise;
  } finally {
    pendingFileLoads.delete(record);
  }
}

async function awaitPendingFileLoads(workspace, path) {
  const normalizedPath = normalizeFilePath(path);
  while (true) {
    const pending = Array.from(pendingFileLoads)
      .filter((record) => record.generation === workspace.generation && isPathUnder(record.path, normalizedPath))
      .map((record) => record.promise);
    if (!pending.length) return;
    await Promise.allSettled(pending);
  }
}

async function awaitLatestStage(file) {
  let pendingStage = null;
  do {
    pendingStage = file?.stagePromise || null;
    if (pendingStage) await pendingStage;
  } while (file?.stagePromise && file.stagePromise !== pendingStage);
  if (file?.stageError) throw file.stageError;
}

async function replaceTextFileContent(file, value) {
  const text = String(value ?? "");
  fileSession.value.fileSystem.policy.assertMemoryWrite(file.path, fileSession.value.fileSystem.policy.getTextSize(text));
  await stageEditorText(file, text);
  file.suppressStage = true;
  try {
    file.model.setValue(text);
    file.lastLegalValue = text;
    file.lastStagedValue = text;
  } finally {
    file.suppressStage = false;
  }
  updateDirtyState(file);
}

function touchDirtyState() {
  dirtyRevision.value += 1;
}

function toggleChangeSelection(path, selected) {
  selected ? selectedChangePaths.add(path) : selectedChangePaths.delete(path);
}

function toggleAllChangesSelection(selected) {
  selectedChangePaths.clear();
  if (selected) dirtyFiles.value.forEach((file) => selectedChangePaths.add(file.path));
}

function pruneSelectedChangePaths() {
  const dirtyPaths = new Set(dirtyFiles.value.map((file) => file.path));
  Array.from(selectedChangePaths).forEach((path) => {
    if (!dirtyPaths.has(path)) selectedChangePaths.delete(path);
  });
}

async function saveSelectedChanges() {
  const files = selectedChangeFiles.value.slice();
  if (!files.length) return;
  let savedCount = 0;
  try {
    for (const file of files) {
      const saved = await saveFile(file, { refresh: false, status: false });
      if (saved) {
        savedCount += 1;
        selectedChangePaths.delete(file.path);
      }
    }
    await refreshTree();
    touchDirtyState();
    setStatus(tr("changes.batchSaved", { count: savedCount }), new Date().toLocaleTimeString(getCurrentLocale()));
  } catch (error) {
    reportError("error.saveFile", error);
  }
}

async function revertSelectedChanges() {
  const files = selectedChangeFiles.value.slice();
  if (!files.length) return;
  const confirmed = await showConfirm(tr("confirm.revertSelected", { count: files.length }), { title: tr("action.revert"), tone: "danger" });
  if (!confirmed) return;
  let revertedCount = 0;
  for (const file of files) {
    await revertFile(file.path, { confirm: false, status: false });
    selectedChangePaths.delete(file.path);
    revertedCount += 1;
  }
  setStatus(tr("changes.batchReverted", { count: revertedCount }), new Date().toLocaleTimeString(getCurrentLocale()));
}

function toggleDirectory(path) {
  collapsedPaths.has(path) ? collapsedPaths.delete(path) : collapsedPaths.add(path);
}

function showContextMenu(event, node) {
  if (!rootHandle.value) return;
  contextMenu.node = node;
  contextMenu.visible = true;
  nextTick(() => {
    const width = 190;
    const height = 330;
    contextMenu.x = Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8));
    contextMenu.y = Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8));
  });
}

function hideContextMenu() {
  contextMenu.visible = false;
}

function hideAllContextMenus() {
  recentFolderMenu.value = null;
  gitFileMenu.value = null;
  hideContextMenu();
  hideChangesContextMenu();
  aiSessionMenuVisible.value = false;
}

async function runContextAction(action) {
  const node = contextMenu.node;
  hideContextMenu();
  if (action === "new-file") await createFileFromContext(node);
  if (action === "new-folder") await createFolderFromContext(node);
  if (action === "save-as") await saveNodeAs(node);
  if (action === "rename") await renameNode(node);
  if (action === "move") await moveNode(node);
  if (action === "copy") await copyNode(node);
  if (action === "delete") await deleteNode(node);
  if (action === "refresh") await refreshTree();
}

function getContextDirectoryPath(node) {
  if (!node) return "";
  return node.kind === "directory" ? node.path : node.parentPath;
}

function joinWorkspacePath(basePath, name) {
  return normalizeWorkspacePath(basePath ? `${basePath}/${name}` : name);
}

function getDirectoryPath(path) {
  const normalized = normalizeWorkspacePath(path);
  const index = normalized.lastIndexOf("/");
  return index === -1 ? "" : normalized.slice(0, index);
}

function canRunPersistentNodeAction(node, action) {
  if (!node || !fileSession.value || !findNodeByPath(diskTree.value, node.path)) return false;
  const capability = action === "copy"
    ? (node.kind === "directory" ? "copyDirectory" : "copy")
    : (node.kind === "directory" ? "moveDirectory" : "move");
  return fileSession.value.fileSystem.supports(capability);
}

async function renameNode(node) {
  if (!node) return;
  const workspace = captureWorkspace();
  const selection = await showPromptWithOption(tr("prompt.renameNode"), node.name, getImmediateOnlyFileActionOption(), {
    title: tr("action.rename"),
    inputLabel: tr("dialog.name"),
    confirmLabel: tr("action.rename"),
    selectOnFocus: true,
  });
  const name = selection?.value;
  if (!name || !isCurrentWorkspace(workspace)) return;
  try {
    const destinationPath = joinFilePath(node.parentPath, normalizeNodeName(name));
    await runPersistentNodeTransfer("rename", node, destinationPath, workspace);
  } catch (error) {
    if (isCurrentWorkspace(workspace)) reportError("error.rename", error);
  }
}

async function moveNode(node) {
  if (!node) return;
  const workspace = captureWorkspace();
  const destinations = getNodeDestinationDirectories(node, "move");
  if (!destinations.length) {
    await showAlert(tr("error.noMoveDestination"), { title: tr("action.move") });
    return;
  }
  const selection = await showSelectWithOption(tr("prompt.moveNode", { path: node.path }), destinations[0].value, destinations, getImmediateOnlyFileActionOption(), {
    title: tr("action.move"),
    inputLabel: tr("dialog.destinationFolder"),
    confirmLabel: tr("action.move"),
  });
  const destinationDirectory = selection?.value;
  if (destinationDirectory === undefined || !isCurrentWorkspace(workspace)) return;
  try {
    await runPersistentNodeTransfer("move", node, joinFilePath(destinationDirectory, node.name), workspace);
  } catch (error) {
    if (isCurrentWorkspace(workspace)) reportError("error.move", error);
  }
}

async function copyNode(node) {
  if (!node) return;
  const workspace = captureWorkspace();
  const destinations = getNodeDestinationDirectories(node, "copy");
  const defaultDestination = destinations.find((destination) => destination.value === node.parentPath)?.value ?? destinations[0]?.value;
  const selection = await showSelectWithOption(tr("prompt.copyNode", { path: node.path }), defaultDestination, destinations, getImmediateOnlyFileActionOption(), {
    title: tr("action.copy"),
    inputLabel: tr("dialog.destinationFolder"),
    confirmLabel: tr("action.copy"),
  });
  const destinationDirectory = selection?.value;
  if (destinationDirectory === undefined || !isCurrentWorkspace(workspace)) return;
  try {
    const destinationPath = await resolveCopyDestinationPath(node, destinationDirectory, workspace);
    await runPersistentNodeTransfer("copy", node, destinationPath, workspace);
  } catch (error) {
    if (isCurrentWorkspace(workspace)) reportError("error.copy", error);
  }
}

function getNodeDestinationDirectories(node, action) {
  const directories = [{ value: "", label: tr("workspace.root") }];
  const visit = (nodes) => nodes.forEach((item) => {
    if (item.kind !== "directory") return;
    directories.push({ value: item.path, label: `/${item.path}` });
    visit(item.children || []);
  });
  visit(tree.value);
  return directories.filter((directory) => {
    if (action === "move" && directory.value === node.parentPath) return false;
    if (node.kind !== "directory") return true;
    return directory.value !== node.path && !isPathUnder(directory.value, node.path);
  });
}

async function resolveCopyDestinationPath(node, directoryPath, workspace) {
  const desiredPath = joinFilePath(directoryPath, node.name);
  if (!await nodeDestinationExists(desiredPath, workspace)) return desiredPath;
  const extensionIndex = node.kind === "file" ? node.name.lastIndexOf(".") : -1;
  const hasExtension = extensionIndex > 0;
  const baseName = hasExtension ? node.name.slice(0, extensionIndex) : node.name;
  const extension = hasExtension ? node.name.slice(extensionIndex) : "";
  for (let index = 1; index <= 1000; index += 1) {
    const suffix = index === 1 ? "-copy" : `-copy-${index}`;
    const candidate = joinFilePath(directoryPath, `${baseName}${suffix}${extension}`);
    if (!await nodeDestinationExists(candidate, workspace)) return candidate;
  }
  throw new Error(tr("error.destinationExists", { path: desiredPath }));
}

async function nodeDestinationExists(path, workspace) {
  assertCurrentWorkspace(workspace);
  if (findNodeByPath(tree.value, path) || getOpenFilesUnderPath(path).length) return true;
  return workspace.session.fileSystem.exists(path);
}

function normalizeNodeName(value) {
  const name = decodeWorkspacePath(value).trim();
  if (!name || name === "." || name === ".." || /[\\/\0]/.test(name)) throw new Error(tr("error.invalidName"));
  return name;
}

async function runPersistentNodeTransfer(action, node, destinationPath, workspace = captureWorkspace()) {
  assertCurrentWorkspace(workspace);
  const sourceNode = findNodeByPath(diskTree.value, node.path);
  if (!sourceNode) throw new Error(tr("error.nodeNotPersisted", { path: node.path }));
  if (!canRunPersistentNodeAction(sourceNode, action)) throw new Error(tr("error.nodeActionUnsupported", { path: sourceNode.path }));

  const sourcePath = sourceNode.path;
  if (sourcePath === destinationPath) {
    if (action === "copy") throw new Error(tr("error.destinationExists", { path: destinationPath }));
    return false;
  }
  assertFilePathAncestors(destinationPath);
  if (sourceNode.kind === "directory" && (isPathUnder(destinationPath, sourcePath) || isPathUnder(sourcePath, destinationPath))) {
    throw new Error(tr("error.overlappingNodeTransfer"));
  }
  if (hasExternalWriteOverlap(sourcePath, workspace.generation) || hasExternalWriteOverlap(destinationPath, workspace.generation)) {
    throw new Error(`File operation is already in progress: ${sourcePath}`);
  }

  const sourceOperationKey = acquireExternalWritePath(sourcePath, workspace.generation);
  const destinationOperationKey = acquireExternalWritePath(destinationPath, workspace.generation);
  let mutationAttempted = false;
  let movedOpenFiles = [];
  try {
    await Promise.all([
      awaitPendingFileLoads(workspace, sourcePath),
      awaitPendingFileLoads(workspace, destinationPath),
    ]);
    const affectedFiles = getOpenFilesUnderPath(sourcePath);
    await Promise.all(affectedFiles.map((file) => awaitLatestStage(file)));
    assertCurrentWorkspace(workspace);
    const dirtyFiles = affectedFiles.filter((file) => file.dirty);
    if (dirtyFiles.length) throw new Error(tr("error.unsavedNodeTransfer", { path: sourcePath, count: dirtyFiles.length }));
    if (findNodeByPath(tree.value, destinationPath) || getOpenFilesUnderPath(destinationPath).length) {
      throw new Error(tr("error.destinationExists", { path: destinationPath }));
    }

    const fileSystem = workspace.session.fileSystem;
    const sourceEntry = await fileSystem.stat(sourcePath);
    if (await fileSystem.exists(destinationPath)) throw new Error(tr("error.destinationExists", { path: destinationPath }));
    movedOpenFiles = action === "copy" ? [] : captureOpenFileViews(sourcePath, destinationPath);
    const options = {
      recursive: sourceEntry.kind === "directory",
      overwrite: false,
      destinationExpectedVersion: null,
      ...(sourceEntry.version != null ? { sourceExpectedVersion: sourceEntry.version } : {}),
    };
    mutationAttempted = true;
    if (action === "copy") await fileSystem.copy(sourcePath, destinationPath, options);
    else if (action === "rename") await fileSystem.rename(sourcePath, destinationPath, options);
    else await fileSystem.move(sourcePath, destinationPath, options);
    assertCurrentWorkspace(workspace);

    workspace.session.forgetBase(destinationPath);
    if (action !== "copy") {
      workspace.session.forgetBase(sourcePath);
      closeOpenFilesUnderPath(sourcePath);
      remapPathSet(collapsedPaths, sourcePath, destinationPath);
      remapAiTouchedPaths(sourcePath, destinationPath);
    }
    if (searchResults.value.length) clearSearchResults();
  } catch (error) {
    if (mutationAttempted && isCurrentWorkspace(workspace)) {
      workspace.session.forgetBase(sourcePath);
      workspace.session.forgetBase(destinationPath);
      await refreshTree();
    }
    throw error;
  } finally {
    releaseExternalWritePath(destinationOperationKey);
    releaseExternalWritePath(sourceOperationKey);
  }

  if (!isCurrentWorkspace(workspace) || !await refreshTree()) return false;
  if (action !== "copy") {
    await restoreOpenFileViews(movedOpenFiles, workspace);
    refreshAiTouchedFlags();
  }
  setStatus(tr(`status.${action === "rename" ? "renamed" : action === "move" ? "moved" : "copied"}`, {
    source: sourcePath,
    destination: destinationPath,
  }), destinationPath);
  return true;
}

function hasExternalWriteOverlap(path, generation = workspaceGeneration) {
  return isExternalWritePath(path, generation) || hasExternalWriteUnder(path, generation);
}

function captureOpenFileViews(sourcePath, destinationPath = sourcePath) {
  return getOpenFilesUnderPath(sourcePath).map((file) => ({
    oldPath: file.path,
    newPath: remapPath(file.path, sourcePath, destinationPath),
    closed: file.closed,
    active: activePath.value === file.path,
    diff: activeDiffPath.value === file.path,
    preview: previewVisible.value && previewOwnerPath.value === file.path,
  }));
}

async function restoreOpenFileViews(files, workspace) {
  let activeFileState = null;
  let previewFile = null;
  for (const state of files) {
    if (state.closed && !state.active && !state.preview) continue;
    const node = findNodeByPath(tree.value, state.newPath) || await workspace.session.fileSystem.stat(state.newPath);
    const file = await ensureAnyFileState(state.newPath, { closed: state.closed, workspace, node });
    if (state.preview) previewFile = file;
    if (state.active) activeFileState = { ...state, file };
  }
  if (activeFileState?.diff) activateDiff(activeFileState.file.path);
  else if (activeFileState) activateFile(activeFileState.file.path);
  if (previewFile) openPreview(previewFile);
}

function remapPath(path, sourcePath, destinationPath) {
  if (path === sourcePath) return destinationPath;
  return path.startsWith(`${sourcePath}/`) ? `${destinationPath}${path.slice(sourcePath.length)}` : path;
}

function remapPathSet(paths, sourcePath, destinationPath) {
  const affected = Array.from(paths).filter((path) => path === sourcePath || path.startsWith(`${sourcePath}/`));
  affected.forEach((path) => paths.delete(path));
  affected.forEach((path) => paths.add(remapPath(path, sourcePath, destinationPath)));
}

function remapAiTouchedPaths(sourcePath, destinationPath) {
  aiSessions.forEach((session) => remapPathSet(session.touchedPaths, sourcePath, destinationPath));
  refreshAiTouchedFlags();
}

async function saveNodeAs(node) {
  if (!node) return;
  const workspace = captureWorkspace();
  const persistedNode = findNodeByPath(diskTree.value, node.path);
  const hasUnsavedChanges = getOpenFilesUnderPath(node.path).some((file) => file.dirty);
  const requiresUnsavedChanges = !persistedNode;
  const pendingDelete = isPathPendingDelete(node.path);
  const selection = await showConfirmWithOption(tr("saveAs.message"), {
    label: tr("saveAs.includeUnsaved"),
    checked: pendingDelete ? false : (requiresUnsavedChanges || hasUnsavedChanges),
    disabled: pendingDelete || requiresUnsavedChanges || !hasUnsavedChanges,
    hint: pendingDelete
      ? tr("saveAs.pendingDelete")
      : requiresUnsavedChanges
        ? tr("saveAs.includeUnsavedRequired")
        : hasUnsavedChanges
          ? tr("saveAs.includeUnsavedHint")
          : tr("saveAs.noUnsaved"),
  }, {
    title: tr("action.saveAs"),
    confirmLabel: tr("action.saveAs"),
  });
  if (!selection || !isCurrentWorkspace(workspace)) return;
  const includeUnsaved = selection.checked;
  const sourceNode = includeUnsaved ? node : persistedNode;
  if (!sourceNode) return;

  try {
    if (sourceNode.kind === "file") {
      await downloadFile({
        fileName: sourceNode.name,
        mimeType: sourceNode.mimeType || getMimeType(sourceNode.name),
        validateFileHandle: async (destination) => {
          assertCurrentWorkspace(workspace);
          if (await workspace.session.fileSystem.isSameFileTarget(sourceNode.path, destination)) throw new Error(tr("error.saveAsSource"));
        },
        openStream: async () => {
          const source = await openSaveAsRead(sourceNode.path, { includeUnsaved, workspace });
          return {
            stream: source.stream,
            size: source.size,
            mimeType: source.mimeType || sourceNode.mimeType || getMimeType(sourceNode.name),
          };
        },
      });
      assertCurrentWorkspace(workspace);
      setStatus(tr("status.savedAs", { name: sourceNode.name }), sourceNode.path);
      return;
    }
    if (!canUseSaveAsPicker("showDirectoryPicker")) {
      const archiveName = `${sourceNode.name}.zip`;
      setStatus(tr("status.packagingFolder", { name: sourceNode.name }), archiveName);
      const entries = createDirectoryDownloadEntries(sourceNode, { includeUnsaved, workspace });
      await downloadDirectory({name: sourceNode.name, entries, allowDirectoryAccess: false});
      assertCurrentWorkspace(workspace);
      setStatus(tr("status.downloadReady", { name: archiveName }), archiveName);
      return;
    }
    const destinationParent = markRaw(await window.showDirectoryPicker({ mode: "readwrite" }));
    assertCurrentWorkspace(workspace);
    const destinationFileSystem = markRaw(createFileSystem({
      type: "local",
      config: { handle: destinationParent },
      policy: createFileOperationPolicy(),
    }));
    await destinationFileSystem.checkAccess("", { writable: true, request: true });
    assertCurrentWorkspace(workspace);
    const destinationPath = normalizeFilePath(sourceNode.name);
    if (await workspace.session.fileSystem.isCopyDestinationInside(sourceNode.path, destinationFileSystem, destinationPath)) throw new Error(tr("error.destinationInsideSource"));
    assertCurrentWorkspace(workspace);
    const existing = await fileExists(destinationFileSystem, destinationPath);
    assertCurrentWorkspace(workspace);
    if (existing) {
      const merge = await showConfirm(tr("confirm.mergeSaveFolder", { name: sourceNode.name }), { title: tr("action.saveAs") });
      if (!merge || !isCurrentWorkspace(workspace)) return;
    }
    if (!existing) await destinationFileSystem.createDirectory(destinationPath);
    assertCurrentWorkspace(workspace);
    await copyTreeNodes(sourceNode.children || [], destinationFileSystem, destinationPath, { includeUnsaved, workspace });
    assertCurrentWorkspace(workspace);
    setStatus(tr("status.savedAs", { name: sourceNode.name }), sourceNode.path);
  } catch (error) {
    if (error.name !== "AbortError" && isCurrentWorkspace(workspace)) reportError("error.saveAs", error);
  }
}

function canUseSaveAsPicker(method) {
  return window.isSecureContext && typeof window[method] === "function";
}

function isPathPendingDelete(path) {
  return Boolean(path && openFiles.get(path)?.deleted);
}

async function copyTreeNodes(nodes, destinationFileSystem, destinationPath, { includeUnsaved = true, workspace = captureWorkspace() } = {}) {
  for (const node of nodes) {
    assertCurrentWorkspace(workspace);
    if (includeUnsaved && openFiles.get(node.path)?.deleted) continue;
    if (node.kind === "directory") {
      const childDestination = joinFilePath(destinationPath, node.name);
      await destinationFileSystem.createDirectory(childDestination, { recursive: true });
      await copyTreeNodes(node.children || [], destinationFileSystem, childDestination, { includeUnsaved, workspace });
      continue;
    }
    const source = await openSaveAsRead(node.path, { includeUnsaved, workspace });
    await destinationFileSystem.writeStream(joinFilePath(destinationPath, node.name), source.stream, {
      createParents: true,
      size: source.size,
    });
  }
}

function createDirectoryDownloadEntries(node, { includeUnsaved = true, workspace = captureWorkspace() } = {}) {
  const entries = [];
  appendDirectoryDownloadEntries(node.children || [], "", entries, { includeUnsaved, workspace });
  return entries;
}

function appendDirectoryDownloadEntries(nodes, parentPath, entries, { includeUnsaved, workspace }) {
  for (const node of nodes) {
    assertCurrentWorkspace(workspace);
    if (includeUnsaved && openFiles.get(node.path)?.deleted) continue;
    const relativePath = parentPath ? `${parentPath}/${node.name}` : node.name;
    if (node.kind === "directory") {
      entries.push({path: relativePath, directory: true});
      appendDirectoryDownloadEntries(node.children || [], relativePath, entries, { includeUnsaved, workspace });
      continue;
    }
    entries.push({
      path: relativePath,
      size: node.size,
      mimeType: node.mimeType || getMimeType(node.name),
      openStream: async () => {
        const source = await openSaveAsRead(node.path, { includeUnsaved, workspace });
        return source.stream;
      },
    });
  }
}

async function openSaveAsRead(path, { includeUnsaved = true, workspace = captureWorkspace() } = {}) {
  assertCurrentWorkspace(workspace);
  if (!includeUnsaved) return workspace.session.fileSystem.openRead(path);
  const file = openFiles.get(path);
  if (file) await awaitLatestStage(file);
  assertCurrentWorkspace(workspace);
  return workspace.session.openRead(path, { view: "effective" });
}

async function fileExists(targetFileSystem, path) {
  try {
    const entry = await targetFileSystem.stat(path);
    if (entry.kind !== "directory") throw new Error(`Destination path is not a directory: ${path}`);
    return true;
  } catch (error) {
    if (error?.code === "FILE_NOT_FOUND") return false;
    throw error;
  }
}

async function createFileFromContext(node) {
  const workspace = captureWorkspace();
  const selection = await showPromptWithOption(tr("prompt.newFile"), "", {
    label: tr("fileAction.applyImmediately"),
    checked: true,
    hint: tr("fileAction.createImmediateHint"),
  }, {
    title: tr("action.newFile"),
    inputLabel: tr("dialog.filePath"),
    confirmLabel: tr("action.newFile"),
  });
  const name = selection?.value;
  if (!name || !isCurrentWorkspace(workspace)) return;
  try {
    const path = joinWorkspacePath(getContextDirectoryPath(node), name);
    if (findNodeByPath(tree.value, path) || openFiles.has(path)) throw new Error(`File already exists: ${path}`);
    assertFilePathAncestors(path);
    if (selection.checked) {
      await createFileOnDisk(path, workspace);
      if (!isCurrentWorkspace(workspace)) return;
      if (!await refreshTree()) return;
      const createdNode = findNodeByPath(diskTree.value, path);
      if (createdNode) await openFile(createdNode);
    } else {
      const file = await createVirtualFileState(path, { closed: false, workspace });
      if (!isCurrentWorkspace(workspace)) return;
      activateFile(file.path);
      setStatus(tr("status.pendingCreate", { path: file.path }), tr("status.unsaved"));
    }
  } catch (error) {
    if (isCurrentWorkspace(workspace)) reportError("error.createFile", error);
  }
}

async function createFolderFromContext(node) {
  const workspace = captureWorkspace();
  const selection = await showPromptWithOption(tr("prompt.newFolder"), "", getImmediateOnlyFileActionOption(), {
    title: tr("action.newFolder"),
    inputLabel: tr("dialog.folderPath"),
    confirmLabel: tr("action.newFolder"),
  });
  const name = selection?.value;
  if (!name) return;
  try {
    const path = joinWorkspacePath(getContextDirectoryPath(node), name);
    if (!isCurrentWorkspace(workspace)) return;
    if (findNodeByPath(tree.value, path)) throw new Error(`File already exists: ${path}`);
    assertFilePathAncestors(path);
    if (isExternalWritePath(path)) throw new Error(`File operation is already in progress: ${path}`);
    await workspace.session.createDirectory(path, { recursive: true });
    if (!isCurrentWorkspace(workspace) || !await refreshTree()) return;
    setStatus(tr("status.refreshed", { name: rootName.value }), path);
  } catch (error) {
    if (isCurrentWorkspace(workspace)) reportError("error.createFolder", error);
  }
}

function assertFilePathAncestors(path) {
  let parentPath = getParentFilePath(path);
  while (parentPath) {
    if (findNodeByPath(tree.value, parentPath)?.kind === "file") {
      throw new Error(`Parent path is a file: ${parentPath}`);
    }
    parentPath = getParentFilePath(parentPath);
  }
}

async function markNodeDeleted(node, workspace = captureWorkspace()) {
  if (!node || node.kind !== "file" || !isCurrentWorkspace(workspace)) return;
  const file = openFiles.get(node.path);
  if (file?.isNew && !file.persisted) {
    await awaitLatestStage(file).catch(() => {});
    if (!isCurrentWorkspace(workspace)) return;
    workspace.session.revert(node.path);
    removeFileState(node.path, { removed: true });
    setStatus(tr("status.deleted", { path: node.path }), tr("status.unsaved"));
    return;
  }
  await markFileDeleted(node.path, { closed: file?.closed ?? true }, workspace);
}

function showChangesContextMenu(event, file) {
  changesContextMenu.file = file;
  changesContextMenu.visible = true;
  nextTick(() => {
    const width = 190;
    const height = 96;
    changesContextMenu.x = Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8));
    changesContextMenu.y = Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8));
  });
}

function hideChangesContextMenu() {
  changesContextMenu.visible = false;
}

async function runChangesContextAction(action) {
  const file = changesContextMenu.file;
  hideChangesContextMenu();
  if (!file) return;
  if (action === "open-diff") activateDiff(file.path);
  if (action === "revert") await revertFile(file.path);
}

async function revertFile(path, options = {}) {
  const file = openFiles.get(path);
  if (!file || !file.dirty) return;
  if (options.confirm !== false && !await showConfirm(tr("confirm.revert", { path }), { title: tr("action.revert"), tone: "danger" })) return;
  await file.stagePromise?.catch(() => {});
  if (file.isNew) {
    fileSession.value.revert(path);
    removeFileState(path, { removed: true });
    if (options.status !== false) setStatus(tr("status.reverted", { path }), "");
    return;
  }
  file.deleted = false;
  fileSession.value.revert(path);
  if (isTextFileState(file)) {
    file.suppressStage = true;
    file.model.setValue(file.savedValue);
    file.suppressStage = false;
    file.lastLegalValue = file.savedValue;
    file.lastStagedValue = file.savedValue;
    file.originalModel?.setValue(file.savedValue);
  } else if (file.fileType === "image") {
    setImageFileBlob(file, file.savedBlob);
  } else if (getActiveBlobFile(file)) {
    setBinaryFileBlob(file, file.savedBlob);
  } else {
    refreshReadonlyPreviewModel(file);
  }
  file.dirty = false;
  if (file.closed) {
    removeFileState(path);
  } else {
    openFiles.set(path, file);
  }
  notifyPreviewFileChanged(path);
  touchDirtyState();
  if (!file.closed && activeDiffPath.value === path) activateFile(path);
  selectedChangePaths.delete(path);
  if (options.status !== false) setStatus(tr("status.reverted", { path }), getLanguageLabel(file.language));
}

async function deleteNode(node) {
  if (!node || !rootHandle.value) return;
  const workspace = captureWorkspace();
  const persistedNode = findNodeByPath(diskTree.value, node.path);
  const memoryOnlyNode = !persistedNode;
  const immediateOnly = node.kind === "directory" && !memoryOnlyNode;
  const dirtyFiles = getOpenFilesUnderPath(node.path).filter((file) => file.dirty);
  const selection = await showConfirmWithOption(tr("confirm.delete", {
    path: node.path,
    folderHint: node.kind === "directory" ? tr("confirm.deleteFolderHint") : "",
    dirtyHint: dirtyFiles.length ? tr("confirm.deleteDirtyHint", { count: dirtyFiles.length }) : "",
  }), {
    label: tr("fileAction.applyImmediately"),
    checked: immediateOnly || !memoryOnlyNode,
    disabled: immediateOnly || memoryOnlyNode,
    hint: immediateOnly
      ? tr("fileAction.immediateOnlyHint")
      : memoryOnlyNode
        ? tr("fileAction.unsavedItemDeleteHint")
        : tr("fileAction.deleteImmediateHint"),
  }, {
    title: tr("action.delete"),
    tone: "danger",
    confirmLabel: tr("action.delete"),
  });
  if (!selection || !isCurrentWorkspace(workspace)) return;
  try {
    if (memoryOnlyNode) {
      await discardMemoryOnlyNode(node, workspace);
      return;
    }
    if (!selection.checked) {
      await markNodeDeleted(node, workspace);
      return;
    }
    if (hasExternalWriteOverlap(node.path, workspace.generation)) throw new Error(`File operation is already in progress: ${node.path}`);
    const operationKey = acquireExternalWritePath(node.path, workspace.generation);
    try {
      await awaitPendingFileLoads(workspace, node.path);
      const affectedFiles = getOpenFilesUnderPath(node.path);
      await Promise.all(affectedFiles.map((file) => awaitLatestStage(file).catch(() => {})));
      if (!isCurrentWorkspace(workspace)) return;
      await workspace.session.fileSystem.remove(node.path, { recursive: node.kind === "directory" });
      if (!isCurrentWorkspace(workspace)) return;
      workspace.session.forgetBase(node.path);
      closeOpenFilesUnderPath(node.path);
    } finally {
      releaseExternalWritePath(operationKey);
    }
    collapsedPaths.delete(node.path);
    if (!await refreshTree()) return;
    setStatus(tr("status.deleted", { path: node.path }), "");
  } catch (error) {
    if (isCurrentWorkspace(workspace)) reportError("error.delete", error);
  }
}

async function discardMemoryOnlyNode(node, workspace) {
  if (hasExternalWriteOverlap(node.path, workspace.generation)) throw new Error(`File operation is already in progress: ${node.path}`);
  const operationKey = acquireExternalWritePath(node.path, workspace.generation);
  try {
    await awaitPendingFileLoads(workspace, node.path);
    const files = getOpenFilesUnderPath(node.path);
    await Promise.all(files.map((file) => awaitLatestStage(file).catch(() => {})));
    if (!isCurrentWorkspace(workspace)) return;
    files.forEach((file) => {
      workspace.session.revert(file.path);
      removeFileState(file.path, { removed: true });
    });
  } finally {
    releaseExternalWritePath(operationKey);
  }
  if (!isCurrentWorkspace(workspace)) return;
  collapsedPaths.delete(node.path);
  setStatus(tr("status.deleted", { path: node.path }), tr("status.unsaved"));
}

function applyTheme() {
  monaco.editor.setTheme(settings.theme);
  diffEditor.value?.updateOptions({ theme: settings.theme });
  applyChromeTheme();
}

function applyChromeTheme() {
  document.body.classList.remove("theme-vs", "theme-vs-dark", "theme-hc-black");
}

function applyLocale(locale) {
  setLocale(locale);
  settings.locale = getCurrentLocale();
  document.documentElement.lang = getCurrentLocale();
}

function applyEditorOptions() {
  const options = { fontSize: settings.fontSize, wordWrap: settings.wordWrap ? "on" : "off", minimap: { enabled: settings.minimap } };
  editor.value?.updateOptions(options);
  diffEditor.value?.updateOptions(options);
  gitPreviewEditor?.updateOptions(options);
}

function resetKeybindings() {
  settings.shortcuts = { ...vscodeShortcuts };
  updateKeybindings();
}

function updateKeybindings() {
  registerKeybindings();
  setStatus(tr("status.shortcutUpdated"), Object.values(settings.shortcuts).join(" · "));
}

function registerKeybindings() {
  keybindingDisposables.splice(0).forEach((disposable) => disposable.dispose());
  const actions = [
    { id: "browser-editor-save", label: tr("action.save"), shortcut: settings.shortcuts.save, run: saveActiveFile },
    { id: "browser-editor-format", label: tr("action.format"), shortcut: settings.shortcuts.format, command: "editor.action.formatDocument" },
    { id: "browser-editor-command-palette", label: tr("commandCenter.title"), shortcut: settings.shortcuts.commandPalette, command: "editor.action.quickCommand" },
    { id: "browser-editor-search", label: tr("panel.search"), shortcut: settings.shortcuts.search, run: () => showPanel("search") },
    { id: "browser-editor-find-references", label: tr("action.findReferences"), shortcut: settings.shortcuts.findReferences, command: "editor.action.goToReferences" },
    { id: "browser-editor-preview", label: tr("action.preview"), shortcut: settings.shortcuts.preview, run: togglePreview },
    { id: "browser-editor-toggle-sidebar", label: tr("action.toggleSidebar"), shortcut: settings.shortcuts.toggleSidebar, run: toggleSidePanel },
    { id: "browser-editor-fold", label: tr("shortcut.fold"), shortcut: settings.shortcuts.fold, command: "editor.fold" },
    { id: "browser-editor-unfold", label: tr("shortcut.unfold"), shortcut: settings.shortcuts.unfold, command: "editor.unfold" },
    { id: "browser-editor-fold-all", label: tr("shortcut.foldAll"), shortcut: settings.shortcuts.foldAll, command: "editor.foldAll" },
    { id: "browser-editor-unfold-all", label: tr("shortcut.unfoldAll"), shortcut: settings.shortcuts.unfoldAll, command: "editor.unfoldAll" },
    { id: "browser-editor-ai-complete", label: tr("action.aiComplete"), shortcut: settings.shortcuts.aiComplete, command: "editor.action.inlineSuggest.trigger" },
  ];
  const validActions = actions.map((action) => ({ ...action, keybinding: parseShortcut(action.shortcut) })).filter((action) => {
    if (!action.keybinding) {
      setStatus(tr("status.shortcutInvalid", { shortcut: action.shortcut }), action.label);
      return false;
    }
    return true;
  });
  validActions.filter((action) => action.command).forEach((action) => {
    keybindingDisposables.push(monaco.editor.addKeybindingRules([
      { keybinding: 0, command: `-${action.command}` },
      { keybinding: action.keybinding, command: action.command },
    ]));
  });
  validActions.filter((action) => !action.command).forEach((action) => {
    keybindingDisposables.push(monaco.editor.addEditorAction({
      id: action.id,
      label: action.label,
      keybindings: [action.keybinding],
      run: action.run,
    }));
  });
}

function parseShortcut(value) {
  const shortcut = String(value || "").trim();
  if (!shortcut || /\s/.test(shortcut)) return null;
  const parts = shortcut.split("+").map((part) => part.trim()).filter(Boolean);
  if (!parts.length) return null;
  let code = 0;
  const key = parts.pop();
  parts.forEach((part) => {
    const mod = part.toLowerCase();
    if (mod === "ctrl" || mod === "cmd" || mod === "meta" || mod === "ctrlcmd") code |= monaco.KeyMod.CtrlCmd;
    if (mod === "shift") code |= monaco.KeyMod.Shift;
    if (mod === "alt" || mod === "option") code |= monaco.KeyMod.Alt;
  });
  const keyCode = getMonacoKeyCode(key);
  return keyCode ? code | keyCode : null;
}

function getMonacoKeyCode(key) {
  const normalized = key.trim();
  if (/^[a-z]$/i.test(normalized)) return monaco.KeyCode[`Key${normalized.toUpperCase()}`];
  if (/^[0-9]$/.test(normalized)) return monaco.KeyCode[`Digit${normalized}`];
  if (/^F([1-9]|1[0-9]|2[0-4])$/i.test(normalized)) return monaco.KeyCode[normalized.toUpperCase()];
  const aliases = { Enter: "Enter", Esc: "Escape", Escape: "Escape", Space: "Space", Tab: "Tab", Backspace: "Backspace", Delete: "Delete", Del: "Delete", Up: "UpArrow", Down: "DownArrow", Left: "LeftArrow", Right: "RightArrow", "[": "BracketLeft", "]": "BracketRight" };
  return monaco.KeyCode[aliases[normalized] || normalized];
}

function parseCommaList(value) {
  return String(value || "").split(",").map((item) => item.trim()).filter(Boolean);
}

function getAgentModels() {
  const models = parseCommaList(settings.ai.agentModels);
  return models.length ? models : parseCommaList(defaultAiSettings.agentModels);
}

function normalizeAgentModelsInput() {
  const models = uniqueStrings(parseCommaList(settings.ai.agentModels));
  if (!models.length) return;
  settings.ai.agentModels = models.join(",");
}

function addAgentModelFromSelect() {
  if (!agentModelToAdd.value) return;
  const models = uniqueStrings([...parseCommaList(settings.ai.agentModels), agentModelToAdd.value]);
  settings.ai.agentModels = models.join(",");
  agentModelToAdd.value = "";
}

function uniqueStrings(values) {
  return Array.from(new Set(values.map((value) => String(value || "").trim()).filter(Boolean)));
}

function getCurrentBackendBaseUrl() {
  return window.location.origin && window.location.origin !== "null" ? window.location.origin : "";
}

function normalizeBackendBaseUrlValue(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

function normalizeBackendBaseUrl() {
  settings.backend.baseUrl = normalizeBackendBaseUrlValue(settings.backend.baseUrl) || defaultBackendSettings.baseUrl;
}

function isBackendEnabled() {
  return Boolean(settings.backend?.enabled);
}

function isWorkspaceLoaded() {
  return Boolean(fileSession.value);
}

function validateBackendEnabled() {
  if (!isBackendEnabled()) throw new Error(tr("ai.error.backendDisabled"));
}

function getAiExposedSshConfigs() {
  return (settings.ssh?.connections || []).filter((connection) => connection.exposeToAi);
}

function isSshAiAvailable() {
  return isBackendEnabled() && getAiExposedSshConfigs().length > 0;
}

function getBackendBaseUrl() {
  const baseUrl = normalizeBackendBaseUrlValue(settings.backend?.baseUrl) || defaultBackendSettings.baseUrl;
  try {
    return new URL(baseUrl).href.replace(/\/+$/, "");
  } catch {
    throw new Error(tr("ai.error.invalidBackendBaseUrl"));
  }
}

function validateAiConfig(model) {
  if (!settings.ai.apiKey.trim() || !model) throw new Error(tr("ai.error.missingConfig"));
}

function validateAiApiKey() {
  if (!settings.ai.apiKey.trim()) throw new Error(tr("ai.error.missingApiKey"));
}

function assertImageOutputSize(path, size) {
  const maxSize = getImageOutputLimit();
  if (Number.isFinite(size) && size > maxSize) throw new FileTooLargeError(path || "generated-image", { size, maxSize, operation: "AI image output" });
}

function getImageOutputLimit() {
  return Math.min(AI_IMAGE_OUTPUT_MAX_FILE_SIZE, fileSession.value.fileSystem.policy.maxMemoryWriteBytes);
}

function getImageMimeTypeForFormat(format) {
  return { jpeg: "image/jpeg", jpg: "image/jpeg", webp: "image/webp", png: "image/png", gif: "image/gif" }[String(format || "png").toLowerCase()] || "image/png";
}

async function fetchAiModels() {
  if (aiModelsLoading.value) return;
  try {
    validateAiApiKey();
    aiModelsLoading.value = true;
    const models = await aiClient.listModels();
    aiAvailableModels.value = models;
    if (models.length) {
      if (!settings.ai.completionModel.trim()) settings.ai.completionModel = models[0];
      if (!parseCommaList(settings.ai.agentModels).length) settings.ai.agentModels = models[0];
    }
    setStatus(tr("status.aiModelsLoaded", { count: models.length }), (settings.ai.baseUrl.trim() || defaultAiSettings.baseUrl));
  } catch (error) {
    setStatus(tr("status.aiModels"), error.message || String(error));
    showAlert(`${tr("settings.aiFetchModels")}: ${error.message || error}`, { tone: "danger" });
  } finally {
    aiModelsLoading.value = false;
  }
}

function createAiAgentState() {
  return shallowReactive({ run: null, pending: [], submission: null, task: null });
}

function createAiSessionDraft(options = {}) {
  return {
    title: "",
    agentModel: String(options.agentModel || getAgentModels()[0] || "").trim(),
    reasoningEffort: settings.ai.reasoningEffort,
    prompt: "",
    saved: Boolean(settings.ai.autoSaveSessions),
    pendingAttachments: [],
    agent: createAiAgentState(),
  };
}

function resetAiSessionDraft(options = {}) {
  aiSessionDraft.agent.submission?.controller.abort();
  Object.assign(aiSessionDraft, createAiSessionDraft(options));
}

function createAiInteractionDialog() {
  return { visible: false, mode: "question", title: "", message: "", options: [], customValue: "", selectedOption: null, confirmLabel: "", cancelLabel: "", tone: "default", commandAction: null };
}

function createAiSession(options = {}) {
  aiSessionSerial += 1;
  const reasoningEffort = options.reasoningEffort || settings.ai.reasoningEffort;
  const now = Date.now();
  const fallbackTitle = tr("ai.defaultSessionTitle", { count: aiSessionSerial });
  return {
    id: `ai-session-${Date.now()}-${aiSessionSerial}`,
    title: String(options.title || "").trim() || fallbackTitle,
    agentModel: String(options.agentModel || getAgentModels()[0] || "").trim(),
    reasoningEffort: aiReasoningEfforts.includes(reasoningEffort) ? reasoningEffort : defaultAiSettings.reasoningEffort,
    prompt: "",
    messages: [],
    loadedDocuments: [],
    commandAuthorizations: [],
    pendingAttachments: [],
    agent: createAiAgentState(),
    touchedPaths: new Set(),
    saved: options.saved ?? Boolean(settings.ai.autoSaveSessions),
    busy: false,
    abortController: null,
    titleBusy: false,
    titleAbortController: null,
    interactionDialog: createAiInteractionDialog(),
    contextUsage: null,
    createdAt: Number(options.createdAt) || now,
    updatedAt: Number(options.updatedAt) || now,
  };
}

async function restoreSavedAiSessions() {
  try {
    const stored = await editorDatabase.listAiSessions();
    const sessions = stored.map(normalizeStoredAiSession).filter(Boolean);
    if (sessions.length) {
      aiSessions.splice(0, aiSessions.length, ...sessions);
      aiSessionSerial = Math.max(sessions.length, ...sessions.map((session) => getAiSessionSerialFromId(session.id)));
    }
  } catch (error) {
    console.warn("Failed to load saved AI sessions", error);
  } finally {
    resetAiSessionDraft();
  }
}

function getAiSessionSerialFromId(id) {
  const match = String(id || "").match(/-(\d+)$/);
  return match ? Number(match[1]) : 0;
}

function normalizeStoredAiSession(value, index) {
  if (!value || typeof value !== "object" || !Array.isArray(value.messages)) return null;
  const fallbackTitle = tr("ai.defaultSessionTitle", { count: index + 1 });
  return {
    id: String(value.id || `ai-session-${Date.now()}-saved-${index + 1}`),
    title: String(value.title || fallbackTitle).trim() || fallbackTitle,
    agentModel: String(getAgentModels()[0] || "").trim(),
    reasoningEffort: settings.ai.reasoningEffort,
    prompt: "",
    messages: value.messages.map(normalizeStoredAiMessage).filter(Boolean),
    loadedDocuments: Array.isArray(value.loadedDocuments) ? value.loadedDocuments.filter((doc) =>
      typeof doc?.source === "string" && typeof doc.content === "string") : [],
    // 旧会话只能从仍保留的用户原话恢复授权，不从助手摘要反推。
    commandAuthorizations: Array.isArray(value.commandAuthorizations) ? value.commandAuthorizations
      : value.messages.filter((message) => message.role === 'user').map((message) => ({type: 'user_message', content: String(message.content || '')})),
    pendingAttachments: [],
    agent: createAiAgentState(),
    touchedPaths: new Set(),
    saved: true,
    busy: false,
    abortController: null,
    titleBusy: false,
    titleAbortController: null,
    interactionDialog: createAiInteractionDialog(),
    contextUsage: null,
    createdAt: normalizeAiSessionTimestamp(value.createdAt),
    updatedAt: normalizeAiSessionTimestamp(value.updatedAt || value.createdAt),
  };
}

function normalizeStoredAiMessage(value) {
  if (!value || typeof value !== "object" || !["user", "assistant", "tool"].includes(value.role)) return null;
  return {
    id: String(value.id || `${Date.now()}-${Math.random().toString(16).slice(2)}`),
    role: value.role,
    content: String(value.content || ""),
    sources: normalizeAiWebSources(value.sources),
  };
}

function normalizeAiSessionTimestamp(value) {
  const timestamp = Number(value);
  return Number.isFinite(timestamp) && timestamp > 0 ? timestamp : Date.now();
}

function markAiSessionChanged(session, delay) {
  if (aiSessionStorageClosed) return;
  session.updatedAt = Date.now();
  if (session.saved) void aiSessionWriter.schedule(session.id, session, delay);
}

function flushAiSessionChanges() {
  for (const flush of aiStreamFlushers.values()) flush();
  return aiSessionWriter.flush();
}

function serializeAiSession(session) {
  return {
    id: session.id,
    createdAt: session.createdAt,
    updatedAt: session.updatedAt,
    title: String(session.title || "").trim() || tr("ai.defaultSessionTitle", { count: aiSessions.indexOf(session) + 1 }),
    loadedDocuments: session.loadedDocuments.map(({source, content}) => ({source, content})),
    commandAuthorizations: JSON.parse(JSON.stringify(session.commandAuthorizations)),
    messages: session.messages.map((message) => ({
      id: message.id,
      role: message.role,
      content: message.tool?.pending ? tr("ai.toolUnconfirmed") : String(message.content || ""),
      sources: message.sources?.length ? normalizeAiWebSources(message.sources) : undefined,
    })),
  };
}

function getActiveAiSession() {
  if (activeAiSession.value) return activeAiSession.value;
  throw new Error("No active AI session");
}

function showAiInteraction(session, interaction, signal) {
  throwIfAiAborted(signal);
  const dialog = session?.interactionDialog;
  if (!dialog) throw new Error("AI session interaction state is unavailable");
  if (dialog.visible || aiInteractionRequests.has(session.id)) throw new Error("This AI session is already waiting for a user interaction");
  return new Promise((resolve) => {
    const abortHandler = () => settleAiInteraction(session, null);
    aiInteractionRequests.set(session.id, { resolve, signal, abortHandler });
    Object.assign(dialog, { ...createAiInteractionDialog(), ...interaction, visible: true });
    signal?.addEventListener("abort", abortHandler, { once: true });
    if (activeAiSessionId.value === session.id) nextTick(focusActiveAiInteraction);
  });
}

function showAiUserQuestion(session, question, options, signal) {
  return showAiInteraction(session, {
    mode: "question",
    title: tr("ai.askUser.title"),
    message: question,
    options,
    confirmLabel: tr("ai.askUser.submit"),
    cancelLabel: tr("ai.askUser.cancel"),
  }, signal);
}

function focusActiveAiInteraction() {
  const dialog = activeAiSession.value?.interactionDialog;
  if (!dialog?.visible) return;
  if (dialog.mode === "question") aiInteractionInput.value?.focus();
  else aiInteractionPrimaryButton.value?.focus();
}

function selectAiInteractionOption(session, option) {
  const dialog = session?.interactionDialog;
  if (!dialog?.visible) return;
  dialog.selectedOption = option;
  dialog.customValue = "";
}

function submitAiInteraction(session) {
  const dialog = session?.interactionDialog;
  if (!dialog?.visible) return;
  if (dialog.mode === "confirm") {
    settleAiInteraction(session, true);
    return;
  }
  const value = dialog.selectedOption?.label || dialog.customValue.trim();
  if (!value) return;
  settleAiInteraction(session, { value, selectedOption: dialog.selectedOption });
}

function cancelAiInteraction(session) {
  settleAiInteraction(session, null);
}

function settleAiInteraction(session, result) {
  const dialog = session?.interactionDialog;
  const request = session ? aiInteractionRequests.get(session.id) : null;
  if (!dialog?.visible || !request) return;
  // 仅由真实 UI 交互写入授权记录；工具输出中的“用户已同意”不能生成记录。
  if (!request.signal?.aborted) {
    if (dialog.mode === 'question') session.commandAuthorizations.push({type: 'user_answer', question: dialog.message, answer: result?.value || '',
      ...(result?.selectedOption ? {selected_option: result.selectedOption} : {}), cancelled: result === null});
    if (dialog.commandAction) {
      const feedback = dialog.customValue.trim();
      const decision = {approved: result === true, ...(feedback ? {user_feedback: feedback} : {})};
      session.commandAuthorizations.push({type: 'command_confirmation', action: dialog.commandAction, ...decision});
      result = decision;
    }
    if (dialog.mode === 'question' || dialog.commandAction) markAiSessionChanged(session);
  }
  aiInteractionRequests.delete(session.id);
  request.signal?.removeEventListener("abort", request.abortHandler);
  Object.assign(dialog, createAiInteractionDialog());
  request.resolve(result);
}

function createAiSessionAndActivate() {
  if (!activeAiSession.value) return;
  const agentModel = activeAiSession.value.agentModel;
  activeAiSessionId.value = "";
  resetAiSessionDraft({ agentModel });
  closeAiHistory();
}

function normalizeActiveAiSessionTitle() {
  if (activeAiSession.value) {
    const session = activeAiSession.value;
    const title = session.title.trim() || tr("ai.defaultSessionTitle", { count: aiSessions.indexOf(session) + 1 });
    if (title !== session.title) aiSessionTitle.value = title;
  } else {
    aiSessionDraft.title = aiSessionDraft.title.trim();
  }
}

function startAiSessionTitleEdit() {
  aiSessionMenuVisible.value = false;
  aiSessionTitleEditing.value = true;
  nextTick(() => {
    aiSessionTitleInput.value?.focus();
    aiSessionTitleInput.value?.select();
  });
}

function finishAiSessionTitleEdit() {
  if (!aiSessionTitleEditing.value) return;
  normalizeActiveAiSessionTitle();
  aiSessionTitleEditing.value = false;
}

function openAiHistory() {
  aiSessionMenuVisible.value = false;
  aiHistoryVisible.value = true;
  nextTick(() => aiHistorySearchInput.value?.focus());
}

function closeAiHistory() {
  aiHistoryVisible.value = false;
  aiHistoryQuery.value = "";
}

function activateAiHistorySession(id) {
  const session = aiSessions.find((item) => item.id === id);
  if (!session) return;
  resetAiSessionDraft();
  activeAiSessionId.value = session.id;
  closeAiHistory();
}

function matchesAiHistoryQuery(session, query) {
  const normalizedQuery = String(query || "").trim().toLocaleLowerCase(getCurrentLocale());
  if (!normalizedQuery) return true;
  return [session.title, session.prompt, ...session.messages.map((message) => message.content)]
    .some((value) => String(value || "").toLocaleLowerCase(getCurrentLocale()).includes(normalizedQuery));
}

function groupAiSessionDrawerItems(sessions) {
  const running = sessions.filter((session) => session.busy || session.titleBusy);
  const temporary = sessions.filter((session) => !session.saved && !session.busy && !session.titleBusy);
  const saved = sessions.filter((session) => session.saved && !session.busy && !session.titleBusy);
  const groups = [];
  if (running.length) groups.push({ label: tr("ai.runningSessions"), sessions: running });
  if (temporary.length) groups.push({ label: tr("ai.temporarySessions"), sessions: temporary });
  const savedByDate = new Map();
  saved.forEach((session) => {
    const label = `${tr("ai.savedSessions")} · ${getAiHistoryDateLabel(session.updatedAt)}`;
    if (!savedByDate.has(label)) savedByDate.set(label, []);
    savedByDate.get(label).push(session);
  });
  savedByDate.forEach((groupedSessions, label) => groups.push({ label, sessions: groupedSessions }));
  return groups;
}

function getAiHistoryDateLabel(timestamp) {
  const date = new Date(timestamp);
  const today = new Date();
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1).getTime();
  if (startOfDate === startOfToday) return tr("ai.historyToday");
  if (startOfDate === yesterday) return tr("ai.historyYesterday");
  return tr("ai.historyEarlier");
}

const historyDateFormat = computed(() => new Intl.DateTimeFormat(getCurrentLocale(), { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }));
function formatHistoryTime(timestamp) {
  return historyDateFormat.value.format(timestamp);
}

function formatAiSessionState(session) {
  if (session.interactionDialog?.visible) return tr(session.interactionDialog.mode === "confirm" ? "ai.interaction.waitingApproval" : "ai.askUser.waiting");
  if (session.busy || session.titleBusy) return tr("ai.running");
  return session.saved ? tr("ai.savedSession") : tr("ai.temporarySession");
}

async function runAiSessionMenuAction(action) {
  aiSessionMenuVisible.value = false;
  if (action === "compress") await compressAiContext();
  if (action === "reset") resetAiConversation();
  if (action === "delete") await deleteActiveAiSession();
}

async function generateAiSessionTitle() {
  const session = getActiveAiSession();
  if (session.busy || session.titleBusy || !session.messages.length) return;
  const model = session.agentModel.trim();
  try {
    validateAiConfig(model);
  } catch (error) {
    await showAlert(error.message || String(error), { tone: "danger" });
    return;
  }
  const controller = markRaw(new AbortController());
  session.titleBusy = true;
  session.titleAbortController = controller;
  try {
    const response = await aiClient.respond({
      model,
      instructions: "Create a concise, specific title for this coding-agent conversation. Return only the title, with no quotes, label, markdown, or trailing punctuation. Use the same language as the user's request and keep it within 80 characters.",
      input: buildAiSessionTitleContext(session),
      options: { store: false, maxOutputTokens: 64 },
      signal: controller.signal,
    });
    const title = normalizeGeneratedAiSessionTitle(getResponseText(response));
    if (!title) throw new Error(tr("ai.error.emptySessionName"));
    session.title = title;
    markAiSessionChanged(session);
    setStatus(tr("ai.sessionNameGenerated"), title);
  } catch (error) {
    if (error.name !== "AbortError") {
      setStatus(tr("status.aiError"), error.message || String(error));
      await showAlert(error.message || String(error), { tone: "danger" });
    }
  } finally {
    if (session.titleAbortController === controller) {
      session.titleBusy = false;
      session.titleAbortController = null;
    }
    void aiSessionWriter.flush(session.id);
  }
}

function buildAiSessionTitleContext(session) {
  const context = session.messages
    .filter((message) => message.role !== "tool")
    .map((message) => `${message.role}: ${String(message.content || "")}`)
    .join("\n---\n");
  if (context.length <= 12000) return context;
  return `${context.slice(0, 6000)}\n---\n${context.slice(-6000)}`;
}

function normalizeGeneratedAiSessionTitle(value) {
  return String(value || "")
    .trim()
    .split(/\r?\n/, 1)[0]
    .replace(/^#+\s*/, "")
    .replace(/^(?:title|session title|会话名称)\s*[:：]\s*/i, "")
    .replace(/^["'`“”‘’]+|["'`“”‘’]+$/g, "")
    .replace(/[。.!！]+$/, "")
    .trim()
    .slice(0, 80);
}

async function deleteActiveAiSession() {
  if (aiBusy.value || !activeAiSession.value) return;
  await deleteAiSessionById(activeAiSessionId.value);
}

async function deleteAiSessionById(id) {
  const index = aiSessions.findIndex((session) => session.id === id);
  if (index === -1) return;
  const session = aiSessions[index];
  if (session.busy || session.titleBusy || session.agent.submission) return;
  const confirmed = await showConfirm(tr("confirm.deleteAiSession"), { title: tr("ai.deleteSession"), tone: "danger" });
  if (!confirmed) return;
  if (session.busy || session.titleBusy || session.agent.submission) return;
  disposeAiMessageResources(session.messages);
  aiSessions.splice(index, 1);
  if (session.saved) void aiSessionWriter.schedule(id, null, 0);
  if (activeAiSessionId.value === id) {
    activeAiSessionId.value = aiSessions[Math.min(index, aiSessions.length - 1)]?.id || "";
    if (!activeAiSessionId.value) resetAiSessionDraft();
  }
  refreshAiTouchedFlags();
  touchDirtyState();
  setStatus(tr("ai.sessionDeleted"), "");
}

function addAiMessage(role, content, meta = {}, session = getActiveAiSession(), delay) {
  if (role === 'user') session.commandAuthorizations.push({type: 'user_message', content: String(content || '')});
  session.messages.push(createAiMessage(role, content, meta));
  markAiSessionChanged(session, delay);
  return session.messages.at(-1);
}

function createAiMessage(role, content, meta = {}) {
  return { id: `${Date.now()}-${Math.random().toString(16).slice(2)}`, role, content, ...meta };
}

function addPendingAiToolMessage(call, args, session, batchIndex, batchSize) {
  const reason = String(args?.reason || "").trim();
  const content = reason ? tr("ai.toolRunningReason", { reason }) : tr("ai.toolRunning");
  return addAiMessage("tool", content, {
    expanded: false,
    tool: { name: call.name, pending: true, cancelled: false, ok: null, args, result: null, batchIndex, batchSize },
  }, session);
}

function appendAiToolPurpose(summary, reason) {
  return reason ? `${summary}\n\n${tr("ai.toolPurpose", { reason })}` : summary;
}

function completeAiToolMessage(message, result) {
  message.content = result.summary || "";
  message.imagePreview = createAiImagePreview(result);
  message.sources = normalizeAiWebSources(result.sources);
  if (!result.ok) message.expanded = true;
  message.tool.pending = false;
  message.tool.cancelled = Boolean(result.cancelled);
  message.tool.interrupted = Boolean(result.interrupted);
  message.tool.ok = Boolean(result.ok);
  message.tool.result = result;
}

function createAiAbortError() {
  return new DOMException(tr("status.aiStopped"), "AbortError");
}

function throwIfAiAborted(signal) {
  if (signal?.aborted) throw createAiAbortError();
}

function getActiveAiTouchedPaths(session = getActiveAiSession()) {
  return session.touchedPaths;
}

function markAiTouchedFile(file, session = getActiveAiSession()) {
  getActiveAiTouchedPaths(session).add(file.path);
  file.aiTouched = true;
}

function refreshAiTouchedFlags() {
  const touchedPaths = new Set();
  aiSessions.forEach((session) => session.touchedPaths.forEach((path) => touchedPaths.add(path)));
  openFiles.forEach((file) => { file.aiTouched = touchedPaths.has(file.path); });
}

function removeAiTouchedPath(path) {
  aiSessions.forEach((session) => session.touchedPaths.delete(path));
  refreshAiTouchedFlags();
}

function renderAiMarkdown(message) {
  const { content } = message;
  const locale = getCurrentLocale();
  const cached = aiMarkdownCache.get(message);
  if (cached && cached.content === content && cached.locale === locale) return cached.html;
  const html = MarkdownUtils.renderMarkdown(content, {
    includeStyle: false,
    enableCodeCopy: message.role === "assistant",
  });
  aiMarkdownCache.set(message, { content, locale, html });
  return html;
}

async function copyAiCode(event) {
  const button = event.target.closest("button[data-copy-code]");
  const code = button?.closest(".markdown-code-block")?.querySelector("pre > code");
  if (!code) return;
  try {
    await CommonUtils.copyToClipboard(code.textContent);
  } catch {
    window.getSelection()?.selectAllChildren(code);
    setStatus(tr("ai.copyCodeFailed"));
    return;
  }
  if (button.classList.contains("copied")) return;
  const label = button.ariaLabel;
  button.classList.add("copied");
  button.ariaLabel = tr("ai.codeCopied");
  setTimeout(() => {
    button.classList.remove("copied");
    button.ariaLabel = label;
  }, 1000);
}

async function handleAiMessagesScroll() {
  const element = aiMessagesEl.value;
  if (!element?.clientHeight) return;
  aiMessagesFollowOutput = element.scrollHeight - element.scrollTop - element.clientHeight <= AI_MESSAGES_SCROLL_TOLERANCE_PX;
  if (aiMessagesFollowOutput || element.scrollTop > AI_MESSAGES_SCROLL_TOLERANCE_PX || aiVisibleMessageCount.value >= aiMessages.value.length) return;

  // 按原首条消息的位置补偿高度，避免将同时到达的末尾输出也计入滚动距离。
  const first = element.querySelector(".ai-message");
  const top = first.getBoundingClientRect().top;
  aiVisibleMessageCount.value = Math.min(aiMessages.value.length, aiVisibleMessageCount.value + AI_MESSAGES_PAGE_SIZE);
  await nextTick();
  if (element.contains(first)) element.scrollTop += first.getBoundingClientRect().top - top;
}

function handleAiMessagesWheel(event) {
  if (event.deltaY < 0) aiMessagesFollowOutput = false;
}

function scrollAiMessagesToBottom(force = false) {
  const element = aiMessagesEl.value;
  if (!element || (!force && !aiMessagesFollowOutput)) return;
  element.scrollTop = element.scrollHeight;
  aiMessagesFollowOutput = true;
}

function handleAiPromptKeydown(event) {
  if (!isAiTextareaSubmitEvent(event)) return;
  event.preventDefault();
  sendAiPrompt();
}

function handleAiQuestionKeydown(event, session) {
  if (!isAiTextareaSubmitEvent(event)) return;
  event.preventDefault();
  submitAiInteraction(session);
}

function isAiTextareaSubmitEvent(event) {
  return event.key === "Enter" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && !event.isComposing;
}

function handleAiPromptPaste(event) {
  const clipboard = event.clipboardData;
  if (!clipboard) return;
  const files = clipboard.files.length
    ? Array.from(clipboard.files)
    : Array.from(clipboard.items || [], (item) => item.getAsFile()).filter(Boolean);
  if (!files.length) return;
  // 剪贴板同时提供文件和文字时，保留输入框原生的文字粘贴行为。
  if (!clipboard.getData("text/plain")) event.preventDefault();
  return addAiAttachments(files);
}

function handleAiAttachmentSelection(event) {
  const input = event.target;
  const files = Array.from(input.files || []);
  input.value = "";
  return addAiAttachments(files);
}

async function addAiAttachments(files) {
  if (!files.length) return;
  const existingKeys = new Set(aiAttachments.value.map(getAiAttachmentFileKey));
  const additions = files.filter((file) => !existingKeys.has(getAiAttachmentFileKey(file)));
  try {
    if (aiAttachments.value.length + additions.length > AI_ATTACHMENT_MAX_COUNT) {
      throw new Error(tr("ai.error.tooManyAttachments", { count: AI_ATTACHMENT_MAX_COUNT }));
    }
    const normalized = additions.map(createAiAttachment);
    const totalSize = [...aiAttachments.value, ...normalized].reduce((total, attachment) => total + attachment.size, 0);
    if (totalSize > AI_ATTACHMENT_MAX_TOTAL_SIZE) {
      throw new Error(tr("ai.error.attachmentsTooLarge", { size: FileUtils.formatFileSize(AI_ATTACHMENT_MAX_TOTAL_SIZE) }));
    }
    aiAttachments.value.push(...normalized);
  } catch (error) {
    await showAlert(error.message || String(error), { tone: "danger" });
  }
}

function createAiAttachment(file) {
  const mimeType = String(file.type || getMimeType(file.name, "")).split(";", 1)[0].toLowerCase();
  const image = AI_ATTACHMENT_IMAGE_TYPES.has(mimeType);
  if (!image && FileUtils.isImageFile(file)) throw new Error(tr("ai.error.unsupportedAttachment", { name: file.name }));
  const maxSize = image ? AI_IMAGE_MAX_FILE_SIZE : AI_TEXT_ATTACHMENT_MAX_FILE_SIZE;
  if (file.size > maxSize) {
    const key = image ? "ai.error.imageAttachmentTooLarge" : "ai.error.textAttachmentTooLarge";
    throw new Error(tr(key, { name: file.name, size: FileUtils.formatFileSize(maxSize) }));
  }
  return {
    id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    name: file.name,
    mimeType: mimeType || (image ? "image/png" : "text/plain"),
    size: file.size,
    lastModified: file.lastModified,
    kind: image ? "image" : "text",
    file: markRaw(file),
  };
}

function getAiAttachmentFileKey(value) {
  return `${value.name}\0${value.size}\0${value.lastModified || 0}`;
}

function removeAiAttachment(id) {
  const index = aiAttachments.value.findIndex((attachment) => attachment.id === id);
  if (index !== -1) aiAttachments.value.splice(index, 1);
}

function clearAiAttachments(attachments) {
  attachments.splice(0, attachments.length);
}

async function prepareAiAttachments(attachments) {
  return Promise.all(attachments.map(async (attachment) => {
    try {
      if (attachment.kind === "image") {
        const dataUrl = FileUtils.normalizeImageDataUrl(await FileUtils.readFileAsDataUrl(attachment.file), attachment.mimeType);
        return { ...attachment, dataUrl, file: undefined };
      }
      // 发送时一次读取并校验内容，草稿只保留文件引用。
      const { content } = await FileUtils.readTextDocument(attachment.file);
      return { ...attachment, text: content, file: undefined };
    } catch (error) {
      const key = isTextReadError(error) ? "ai.error.unsupportedAttachment" : "ai.error.readAttachment";
      throw new Error(tr(key, { name: attachment.name }));
    }
  }));
}

function formatJsonForDisplay(value) {
  try {
    return JSON.stringify(value ?? null, null, 2);
  } catch {
    return String(value ?? "");
  }
}

function createAiImagePreview(result) {
  const path = result?.image_path;
  const file = path ? openFiles.get(path) : null;
  const blob = getActiveImageBlob(file);
  if (!blob) return null;
  return { path, objectUrl: URL.createObjectURL(blob), size: blob.size, mimeType: blob.type || file.mimeType };
}

function disposeAiMessageResources(messages) {
  (messages || []).forEach((message) => {
    if (message.imagePreview?.objectUrl) URL.revokeObjectURL(message.imagePreview.objectUrl);
  });
}

function registerInlineCompletions() {
  inlineCompletionDisposables.splice(0).forEach((disposable) => disposable.dispose());
  const languages = getEditorFeatureLanguageIds();
  languages.forEach((language) => {
    inlineCompletionDisposables.push(monaco.languages.registerInlineCompletionsProvider(language, {
      async provideInlineCompletions(model, position, context, token) {
        if (!settings.ai.apiKey.trim() || !settings.ai.completionModel.trim()) return { items: [] };
        const file = getFileByModel(model);
        if (!file) return { items: [] };
        if (context.triggerKind !== monaco.languages.InlineCompletionTriggerKind.Explicit) return { items: [] };
        abortAiCompletionRequest();
        const snapshot = getAiCompletionSnapshot(model, position);
        const requestId = ++aiCompletionRequestSerial;
        if (token?.isCancellationRequested || requestId !== aiCompletionRequestSerial || !isAiCompletionSnapshotCurrent(snapshot)) return { items: [] };
        if (aiCompletionInFlight) return { items: [] };
        const controller = new AbortController();
        aiCompletionAbortController = controller;
        aiCompletionInFlight = true;
        try {
          const insertText = await requestAiCompletion(file, model, position, controller.signal);
          if (token?.isCancellationRequested || requestId !== aiCompletionRequestSerial || !isAiCompletionSnapshotCurrent(snapshot) || !insertText.trim()) return { items: [] };
          return { items: [{ insertText, range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column) }] };
        } catch (error) {
          if (error.name !== "AbortError") console.warn("AI completion failed", error);
          return { items: [] };
        } finally {
          if (aiCompletionAbortController === controller) {
            aiCompletionAbortController = null;
            aiCompletionInFlight = false;
          }
        }
      },
      disposeInlineCompletions() {},
      freeInlineCompletions() {},
    }));
  });
}

function registerReferenceProviders() {
  referenceProviderDisposables.splice(0).forEach((disposable) => disposable.dispose());
  const languages = getEditorFeatureLanguageIds();
  languages.forEach((language) => {
    referenceProviderDisposables.push(monaco.languages.registerReferenceProvider(language, {
      provideReferences(model, position, context, token) {
        return provideWorkspaceReferences(model, position, token);
      },
    }));
  });
}

function getEditorFeatureLanguageIds() {
  const monacoLanguages = monaco?.languages?.getLanguages?.().map((language) => language.id) || [];
  return Array.from(new Set(["plaintext", ...languageOptions.map((item) => item.id), ...monacoLanguages]));
}

async function provideWorkspaceReferences(model, position, token) {
  const word = model.getWordAtPosition(position);
  if (!word?.word) return [];
  const fileNodes = collectFileNodes(tree.value, WORKSPACE_REFERENCE_FILE_LIMIT);
  const references = [];
  for (const node of fileNodes) {
    if (token?.isCancellationRequested) return [];
    const content = await readWorkspaceTextForNode(node, token);
    if (content === null) continue;
    const uri = getWorkspaceModelUri(node.path);
    let workspaceModel = monaco.editor.getModel(uri);
    let createdModel = false;
    if (!workspaceModel) {
      if (monaco.editor.getModels().length >= MONACO_MODEL_SOFT_LIMIT) break;
      workspaceModel = getOrCreateWorkspaceModel(content, getMonacoLanguageId(getLanguageId(node.name)), node.path, true);
      createdModel = true;
    }
    const referenceCount = references.length;
    const matches = workspaceModel.findMatches(word.word, false, false, true, null, false, WORKSPACE_REFERENCE_RESULT_LIMIT - references.length);
    matches.forEach((match) => {
      if (isExactWordMatch(workspaceModel, match.range, word.word)) references.push({ uri: workspaceModel.uri, range: match.range });
    });
    if (createdModel) {
      if (references.length > referenceCount) workspaceModelPaths.add(node.path);
      else workspaceModel.dispose();
    }
    if (references.length >= WORKSPACE_REFERENCE_RESULT_LIMIT) break;
  }
  return references;
}

function isExactWordMatch(model, range, word) {
  const matchWord = model.getWordAtPosition({ lineNumber: range.startLineNumber, column: range.startColumn });
  return matchWord?.word === word && matchWord.startColumn === range.startColumn && matchWord.endColumn === range.endColumn;
}

function registerCompletionInvalidation() {
  inlineCompletionDisposables.push(editor.value.onDidChangeModelContent(invalidateAiCompletionRequest));
  inlineCompletionDisposables.push(editor.value.onDidChangeCursorPosition(invalidateAiCompletionRequest));
}

function invalidateAiCompletionRequest() {
  aiCompletionRequestSerial += 1;
  abortAiCompletionRequest();
}

function abortAiCompletionRequest() {
  if (!aiCompletionAbortController) return;
  aiCompletionRequestSerial += 1;
  aiCompletionAbortController.abort();
  aiCompletionAbortController = null;
  aiCompletionInFlight = false;
}

function getAiCompletionSnapshot(model, position) {
  return { model, versionId: model.getVersionId(), lineNumber: position.lineNumber, column: position.column };
}

function isAiCompletionSnapshotCurrent(snapshot) {
  const position = editor.value?.getPosition();
  return editor.value?.getModel() === snapshot.model
    && snapshot.model.getVersionId() === snapshot.versionId
    && position?.lineNumber === snapshot.lineNumber
    && position?.column === snapshot.column;
}

async function requestAiCompletion(file, model, position, signal) {
  validateAiConfig(settings.ai.completionModel.trim());
  const value = model.getValue();
  const offset = model.getOffsetAt(position);
  const prefixChars = AI_COMPLETION_MANUAL_PREFIX_CHARS;
  const suffixChars = AI_COMPLETION_MANUAL_SUFFIX_CHARS;
  const prefix = value.slice(Math.max(0, offset - prefixChars), offset);
  const suffix = value.slice(offset, Math.min(value.length, offset + suffixChars));
  const response = await aiClient.respond({
    model: settings.ai.completionModel.trim(),
    instructions: "You are a code completion engine. Return only the missing text to insert at <CURSOR>. Do not repeat existing code before or after the cursor. Do not output the whole function/class/block when only a part is missing. No markdown.",
    input: `File: ${file.path}\nLanguage: ${file.language}\n\n${prefix}<CURSOR>${suffix}`,
    options: { store: false, reasoningEffort: "low", verbosity: "low", maxOutputTokens: AI_COMPLETION_MANUAL_MAX_OUTPUT_TOKENS },
    signal,
  });
  const text = getResponseText(response).replace(/^```[\w-]*\n?/, "").replace(/```$/, "");
  const meta = response.meta;
  if (meta) setStatus(tr("status.aiCompletion"), `${meta.ms}ms · ${(meta.bytes / 1024).toFixed(1)}KB`);
  return text;
}

async function sendAiPrompt() {
  let session = activeAiSession.value;
  const target = session || aiSessionDraft;
  const state = target.agent;
  const draft = target.prompt;
  const selectedAttachments = [...target.pendingAttachments];
  if ((!draft.trim() && !selectedAttachments.length) || state.submission || session?.titleBusy || (session?.busy && !state.task)) return;
  const submission = { controller: new AbortController(), workspace: captureWorkspace(), model: target.agentModel.trim(), reasoningEffort: target.reasoningEffort };
  const prompt = draft.trim() || tr("ai.attachmentOnlyPrompt");
  state.submission = submission;
  try {
    validateAiConfig(submission.model);
    const attachments = await prepareAiAttachments(selectedAttachments);
    throwIfAiAborted(submission.controller.signal);
    assertCurrentWorkspace(submission.workspace);
    if (target.agent !== state || state.submission !== submission) return;
    if (target.prompt === draft) target.prompt = "";
    const selectedIds = new Set(selectedAttachments.map((attachment) => attachment.id));
    target.pendingAttachments = target.pendingAttachments.filter((attachment) => !selectedIds.has(attachment.id));
    if (!session) {
      const created = createAiSession({ title: target.title, agentModel: submission.model, reasoningEffort: submission.reasoningEffort, saved: target.saved });
      created.prompt = target.prompt;
      created.pendingAttachments = target.pendingAttachments;
      aiSessions.push(created);
      session = aiSessions.find((item) => item.id === created.id);
      if (!activeAiSession.value) activeAiSessionId.value = session.id;
      state.submission = null;
      resetAiSessionDraft();
    }
    aiStreamFlushers.get(session.id)?.();
    const message = addAiMessage("user", formatAiUserMessage(prompt, attachments), {}, session, 0);
    const agent = session.agent;
    agent.pending = [...agent.pending, { prompt, attachments, messageId: message.id,
      workspace: submission.workspace, model: submission.model, reasoningEffort: submission.reasoningEffort }];
    if (agent.run) {
      if (agent.run.stopKind !== "stop") agent.run.stopKind = "interrupt";
      agent.run.controller.abort();
    }
    if (!agent.task) {
      session.busy = true;
      agent.task = Promise.resolve().then(() => drainAiSubmissions(session));
    }
  } catch (error) {
    if (submission.controller.signal.aborted || target.agent !== state || state.submission !== submission) return;
    if (error.name !== "AbortError") {
      if (session) addAiMessage("assistant", error.message || String(error), {}, session);
      else if (!activeAiSession.value) await showAlert(error.message || String(error), { tone: "danger" });
    }
  } finally {
    if (state.submission === submission) state.submission = null;
  }
}

async function drainAiSubmissions(session) {
  const state = session.agent;
  let context = null;
  let workspace = null;
  try {
    while (state.pending.length) {
      const submissions = state.pending;
      state.pending = [];
      workspace ||= submissions[0].workspace;
      assertCurrentWorkspace(workspace);
      submissions.forEach((submission) => assertCurrentWorkspace(submission.workspace));
      const [first, ...rest] = submissions;
      if (!context) {
        context = { continuation: undefined, input: buildAgentInputMessages(first.prompt, session, first.attachments, submissions.map((item) => item.messageId)) };
        rest.forEach((item) => context.input.push(buildAgentRequestInputMessage(item.prompt, session, item.attachments)));
      } else {
        submissions.forEach((item) => context.input.push(buildAgentRequestInputMessage(item.prompt, session, item.attachments)));
      }
      const run = shallowReactive({ controller: new AbortController(), stopKind: "", context, workspace });
      state.run = run;
      session.abortController = markRaw(run.controller);
      try {
        await runAiAgent(run, session, first);
        if (!run.stopKind && activeAiSession.value === session) setStatus(tr("status.aiCompleted"), first.model);
      } catch (error) {
        if (error.name === "AbortError" || run.controller.signal.aborted) {
          if (run.stopKind !== "interrupt") addAiMessage("assistant", tr("status.aiStopped"), {}, session);
          if (run.stopKind !== "interrupt" && activeAiSession.value === session) setStatus(tr("status.aiStopped"), "");
        } else {
          addAiMessage("assistant", error.message || String(error), {}, session);
          if (activeAiSession.value === session) setStatus(tr("status.aiError"), error.message || String(error));
        }
      } finally {
        if (state.run === run) state.run = null;
        if (session.abortController === run.controller) session.abortController = null;
        void aiSessionWriter.flush(session.id);
      }
      if (run.stopKind === "stop") {
        context = null;
        workspace = null;
      }
    }
  } catch (error) {
    state.pending = [];
    addAiMessage("assistant", error.name === "AbortError" ? tr("ai.workspaceChanged") : error.message || String(error), {}, session);
  } finally {
    state.run = null;
    state.task = null;
    session.busy = false;
    void aiSessionWriter.flush(session.id);
  }
}

function stopAiSession(session) {
  aiStreamFlushers.get(session.id)?.();
  const state = session.agent;
  state.submission?.controller.abort();
  state.submission = null;
  state.pending = [];
  if (state.run) state.run.stopKind = "stop";
  session.abortController?.abort();
}

function stopAiTask() {
  const session = activeAiSession.value;
  if (session) {
    stopAiSession(session);
    session.titleAbortController?.abort();
  } else {
    aiSessionDraft.agent.submission?.controller.abort();
    aiSessionDraft.agent.submission = null;
  }
  if (session) void aiSessionWriter.flush(session.id);
  void nextTick(scrollAiMessagesToBottom);
}

function resetAiConversation() {
  if (aiBusy.value || !canResetAiConversation.value) return;
  const session = activeAiSession.value;
  if (!session) {
    resetAiSessionDraft();
    setStatus(tr("ai.conversationReset"), "");
    return;
  }
  aiPrompt.value = "";
  disposeAiMessageResources(session.messages);
  session.messages.splice(0, session.messages.length);
  session.loadedDocuments.splice(0);
  session.commandAuthorizations.splice(0, session.commandAuthorizations.length);
  clearAiAttachments(session.pendingAttachments);
  session.touchedPaths.clear();
  session.contextUsage = null;
  session.title = tr("ai.defaultSessionTitle", { count: aiSessions.indexOf(session) + 1 });
  markAiSessionChanged(session, 0);
  refreshAiTouchedFlags();
  touchDirtyState();
  setStatus(tr("ai.conversationReset"), "");
}

async function compressAiContext() {
  const session = getActiveAiSession();
  if (session.busy || !session.messages.length) return;
  const model = session.agentModel.trim();
  try {
    validateAiConfig(model);
  } catch (error) {
    addAiMessage("assistant", error.message, {}, session);
    return;
  }
  const controller = markRaw(new AbortController());
  session.abortController = controller;
  session.busy = true;
  const beforeLength = formatAiUsage(session.contextUsage);
  const touchedPaths = getActiveAiTouchedPaths(session);
  try {
    const payload = {
      model,
      instructions: "Compress the provided AI assistant conversation into a concise but complete context summary for future coding-agent turns. Preserve user goals, decisions, file paths, tool results, pending unsaved changes, AI-created files, deleted/pending-delete files, and unresolved issues. Do not add markdown fences.",
      input: `Workspace: ${rootName.value || "unknown"}\nAI-touched files: ${formatFileStateList(getAiTouchedFiles(session), { touchedPaths })}\nDirty files: ${formatFileStateList(dirtyFiles.value, { touchedPaths })}\n\nConversation to compress:\n${formatRecentAiMessages({ includePendingUserMessage: true, session })}`,
      options: { store: false, maxOutputTokens: 4096 },
      signal: controller.signal,
    };
    if (session.reasoningEffort && session.reasoningEffort !== "default") payload.options.reasoningEffort = session.reasoningEffort;
    const response = await aiClient.respond(payload);
    updateAiContextUsage(response, session);
    const summary = getResponseText(response).trim();
    if (!summary) throw new Error("Empty compressed context");
    disposeAiMessageResources(session.messages);
    session.messages.splice(0, session.messages.length, createAiMessage("assistant", `# ${tr("ai.contextSummaryTitle")}\n\n${summary}`));
    markAiSessionChanged(session);
    await nextTick();
    setStatus(tr("ai.contextCompressed"), `${beforeLength} -> ${formatAiUsage(session.contextUsage)}`);
  } catch (error) {
    if (error.name === "AbortError") {
      setStatus(tr("status.aiStopped"), "");
    } else {
      addAiMessage("assistant", error.message || String(error), {}, session);
      setStatus(tr("status.aiError"), error.message || String(error));
    }
  } finally {
    if (session.abortController === controller) {
      session.busy = false;
      session.abortController = null;
    }
    void aiSessionWriter.flush(session.id);
  }
}

function getResponseSources(response) {
  return normalizeAiWebSources((response.output || []).filter((item) => item.type === "message").flatMap((item) => item.sources || []));
}

async function requestAiAgentResponse(request, session, run) {
  let message = null;
  let pendingOutput = null, timer = null, nextDisplayAt = 0;
  // 每个事件都带有完整快照。首帧立即展示，后续只渲染间隔内的最后一帧。
  const flush = () => {
    clearTimeout(timer);
    timer = null;
    const output = pendingOutput;
    pendingOutput = null;
    if (!output || session.agent.run !== run || aiSessionStorageClosed) return;
    nextDisplayAt = performance.now() + AI_STREAM_RENDER_INTERVAL_MS;
    const text = getResponseText({ output });
    const sources = getResponseSources({ output });
    if (!text && !sources.length) {
      if (!message) return;
      session.messages.splice(session.messages.indexOf(message), 1);
      message = null;
      markAiSessionChanged(session, AI_STREAM_SAVE_INTERVAL_MS);
    } else if (!message) {
      message = addAiMessage("assistant", text, { sources }, session, AI_STREAM_SAVE_INTERVAL_MS);
    } else {
      Object.assign(message, { content: text, sources });
      markAiSessionChanged(session, AI_STREAM_SAVE_INTERVAL_MS);
    }
    void nextTick(() => { if (activeAiSession.value === session) scrollAiMessagesToBottom(); });
  };
  const onEvent = (event) => {
    throwIfAiAborted(request.signal);
    if (session.agent.run !== run) throw createAiAbortError();
    assertCurrentWorkspace(run.workspace);
    if (event.type === "reset") {
      pendingOutput = [];
      flush();
      nextDisplayAt = 0;
    } else if (event.type === "output") {
      pendingOutput = event.output;
      const delay = nextDisplayAt - performance.now();
      if (delay <= 0) flush();
      else if (timer === null) timer = setTimeout(flush, delay);
    }
  };
  aiStreamFlushers.set(session.id, flush);
  try {
    const response = await aiClient.respond({ ...request, onEvent });
    flush();
    return response;
  } catch (error) {
    flush();
    // 中断中的响应没有续接令牌，只把已经展示的文字记入尚未消费的输入。
    if (message?.content) run.context.input.push({ role: "assistant", content: message.content });
    throw error;
  } finally {
    aiStreamFlushers.delete(session.id);
  }
}

function interruptedAiToolResult(started) {
  return { ok: false, interrupted: true, execution_state: started ? "unknown" : "not_started",
    summary: tr(started ? "ai.toolUnconfirmed" : "ai.toolNotStarted") };
}

function interruptedAiOutputResult(entry) {
  if (entry.call.type === "web_search") return handleAiWebSearchCall(entry.call);
  if (entry.call.type === "image") return { ok: false, interrupted: true, status: entry.call.status,
    local_save_state: entry.started ? "unknown" : "not_started",
    summary: tr("ai.imageInterrupted", { status: entry.call.status }),
    ...(entry.args.output_path ? { output_path: entry.args.output_path } : {}) };
  return interruptedAiToolResult(entry.started);
}

function recordAiToolResult(entry, result, input, session) {
  if (entry.result) return;
  // 跨轮对话读取摘要，命令被拒绝或中断时也要保留本次调用的用途。
  if (entry.call.name === "execute_ssh_command" || entry.call.name === "execute_executor_command") {
    const reason = typeof entry.args?.reason === "string" ? entry.args.reason.trim() : "";
    result.summary = appendAiToolPurpose(result.summary, reason);
  }
  entry.result = result;
  completeAiToolMessage(entry.message, result);
  markAiSessionChanged(session);
  if (entry.call.type === "tool_call") input.push({ type: "tool_result", callId: entry.call.id, output: result });
}

async function runAiAgent(run, session, runConfig) {
  const { context, workspace } = run;
  const signal = run.controller.signal;
  const instructions = getAgentInstructions();
  const model = runConfig.model;
  const reasoningEffort = runConfig.reasoningEffort;
  const options = reasoningEffort && reasoningEffort !== "default" ? { reasoningEffort } : {};
  while (true) {
    throwIfAiAborted(signal);
    assertCurrentWorkspace(workspace);
    const response = await requestAiAgentResponse({ model, instructions, input: context.input, continuation: context.continuation, tools: getAiToolDefinitions(), options, signal }, session, run);
    // 只有完整成功的响应才能替换续接点；此后的每个函数调用都必须有且仅有一个结果。
    if (response.status === "completed") {
      context.continuation = response.continuation;
      context.input = [];
    } else if (getResponseText(response)) {
      context.input.push({ role: "assistant", content: getResponseText(response) });
    }
    updateAiContextUsage(response, session);
    const outputCalls = response.output.filter((item) => !["message", "reasoning"].includes(item.type));
    if (!getResponseText(response).trim() && !getResponseSources(response).length && !outputCalls.length) throw new Error(tr("ai.error.emptyResponse"));
    const imageInputs = [];
    const entries = outputCalls.map((call, index) => {
      // 执行参数单独规范化；协议原始参数仍由续接令牌保留。
      const args = call.type === "tool_call" ? normalizeToolArguments(call.arguments, getAiToolDefinitionByName(call.name)?.parameters)
        : call.type === "image" ? { output_format: call.format }
          : call.type === "web_search" ? call.action : {};
      return { call, args, started: false, result: null,
        message: addPendingAiToolMessage({ name: call.type === "tool_call" ? call.name : call.type }, args, session, index + 1, outputCalls.length) };
    });
    try {
      await nextTick();
      if (activeAiSession.value === session) scrollAiMessagesToBottom();
      for (const entry of entries) {
        throwIfAiAborted(signal);
        assertCurrentWorkspace(workspace);
        entry.started = true;
        try {
          let result;
          switch (entry.call.type) {
            case "tool_call":
              result = entry.call.name === "read_image"
                ? await runAiReadImageToolCall(entry.args, imageInputs)
                : await runAiToolCall(entry.call, entry.args, session, signal, imageInputs);
              break;
            case "image":
              result = await handleAiImageGenerationCall(entry.call, entry.args, session, signal, workspace);
              break;
            case "web_search":
              result = handleAiWebSearchCall(entry.call);
              break;
            default:
              result = { ok: false, summary: tr("ai.error.unsupportedOutput", { type: entry.call.name || entry.call.type }) };
          }
          // 工具真实返回的结果优先于打断标记，不能把已完成写入改成“已取消”。
          recordAiToolResult(entry, result, context.input, session);
        } catch (error) {
          const result = error.name === "AbortError" || signal.aborted ? interruptedAiOutputResult(entry)
            : { ok: false, summary: error.message || String(error) };
          recordAiToolResult(entry, result, context.input, session);
          throw error;
        }
        throwIfAiAborted(signal);
        await nextTick();
        if (activeAiSession.value === session) scrollAiMessagesToBottom();
      }
    } finally {
      entries.forEach((entry) => { if (!entry.result) recordAiToolResult(entry, interruptedAiOutputResult(entry), context.input, session); });
      if (imageInputs.length) context.input.push(buildImageInputMessage(imageInputs));
    }
    if (!outputCalls.some((call) => call.type === "tool_call")) return;
  }
}

async function handleAiImageGenerationCall(image, args, session, signal, workspace) {
  try {
    assertCurrentWorkspace(workspace);
    throwIfAiAborted(signal);
    if (!isWorkspaceLoaded()) throw new Error(tr("ai.error.noWorkspace"));
    if (image.status && image.status !== "completed") throw new Error(tr("ai.error.hostedToolStatus", { type: image.type, status: image.status }));
    if (typeof image.base64 !== "string" || !image.base64.trim()) throw new Error(tr("ai.error.emptyImageResult"));
    const format = normalizeImageOutputFormat(args.output_format, `image.${args.output_format}`);
    const path = `generated-image-${crypto.randomUUID()}.${format}`;
    args.output_path = path;
    assertImageOutputSize(path, FileUtils.getBase64DecodedSize(image.base64));
    const blob = FileUtils.base64ToBlob(image.base64, getImageMimeTypeForFormat(format));
    return okTool(await stageGeneratedImage({ path, blob, session, signal, createOnly: true, workspace }));
  } catch (error) {
    if (error.name === "AbortError" || signal.aborted) throw error;
    return { ok: false, summary: error.message || String(error) };
  }
}

function handleAiWebSearchCall(call) {
  const action = call.action || {};
  const ok = call.status === "completed" && !call.error;
  const actionLabel = { search: "ai.webSearch.search", open_page: "ai.webSearch.openPage", find_in_page: "ai.webSearch.findInPage" }[action.type] || "ai.webSearch.search";
  const sources = normalizeAiWebSources(call.sources);
  const summary = ok ? tr(actionLabel) : tr("ai.error.hostedToolStatus", { type: call.type, status: call.status || "unknown" });
  return { ok, summary, status: call.status, action, sources, error: call.error || null };
}

function normalizeAiWebSources(values) {
  const sources = new Map();
  for (const source of Array.isArray(values) ? values : []) {
    if (typeof source?.url !== "string" || !/^https?:\/\//i.test(source.url) || /[\s\u0000-\u001f\u007f]/.test(source.url)) continue;
    try {
      const url = new URL(source.url);
      if (url.username || url.password || sources.has(url.href)) continue;
      sources.set(url.href, { url: url.href, title: typeof source.title === "string" && source.title.trim() ? source.title : url.href });
    } catch {
      // 无效来源只忽略链接，不影响回答和其他工具结果。
    }
  }
  return [...sources.values()];
}

async function runAiReadImageToolCall(args, imageInputs) {
  try {
    const image = await aiToolReadImage(args.path);
    imageInputs.push(image);
    return {
      ok: true,
      summary: tr("ai.summary.imageAttached", { path: image.path }),
      path: image.path,
      mime_type: image.mimeType,
      size: image.size,
    };
  } catch (error) {
    if (error.name === "AbortError") throw error;
    return { ok: false, summary: error.message || String(error) };
  }
}

async function viewBrowserTab(tabId) {
  try {
    await showBrowserPage(tabId);
  } catch (error) {
    if (browserDialog.visible) browserDialog.error = error.message || String(error);
    else await showAlert(error.message || String(error));
  }
}

function buildImageInputMessage(images) {
  const content = [];
  images.forEach((image) => {
    const revision = image.source === "preview_screenshot" ? ` (revision ${image.revision})` : "";
    const staged = image.stagedPath ? `; staged at ${image.stagedPath} (unsaved)` : "";
    content.push({ type: "text", text: `Image attached from ${image.source || "read_image"}: ${image.path}${revision}${staged}` });
    content.push({ type: "image", url: image.dataUrl, detail: "auto" });
  });
  return { role: "user", content };
}

function getAgentInstructions() {
  const instructions = [
    "You are an autonomous coding assistant inside a browser-based Monaco editor.",
    "You run in a browser sandbox. Access to the user's workspace and other environments depends on the current connections and tool permissions.",
    getBrowserRegionalContextInstruction(),
    "Be concise and direct by default. Follow the user's requested format and level of detail, including requests for full content.",
    "Apply clarifications and corrections to the ongoing task, keeping goals and constraints that still apply. If the user asks only for an explanation, answer without making changes.",
    "Before changing code, understand the surrounding conventions and follow the existing style, patterns, naming, and libraries.",
    "Work from the file's current contents and preserve existing user edits. If those edits directly conflict with the request, ask the user how to resolve the conflict.",
    "Do not assume a library or framework is available just because it is common; rely on what the project already uses.",
    "Follow security best practices. Never introduce code that exposes, logs, or commits secrets, keys, or credentials.",
    "Do not add code comments unless they are needed to explain non-obvious behavior or the user asks for them.",
    "When multiple independent tool calls are needed and their inputs are already known, issue those tool calls together in the same response instead of one per round. Prefer batch tools when available to reduce latency and token usage.",
    "Optional typed tool parameters can be omitted or passed as null. Arbitrary JSON payloads preserve null values.",
    "Use loadDocument when the user or workspace instructions ask to load documents into context, or when a referenced coding standard or specification will guide the task. Reuse full text already in the instructions or session document snapshots. Batch the remaining workspace paths and HTTP(S) URLs. For one-off file or HTTP lookups, read_file or request_proxy is sufficient.",
    "Judge completion by the outcome the user requested. When asked to act, carry out the work with available tools, follow their approval flows, and verify the result. After a recoverable failure, adjust your approach and continue within the authorized scope. If you cannot make further progress, explain what is blocking completion.",
    "Verify code changes through the feature's normal entry point. Preserve behavior existing callers rely on unless the request changes it. State what you could not verify.",
    "Make focused tool calls and reuse results that already establish the facts you need. For simple lookups or potentially large results, set available output limits to the minimum needed to complete the task.",
    "Choose an execution environment from the user's requested target and keep that boundary throughout the task. A failure in one environment does not grant permission to move execution to another environment. Remote-host tools are only for tasks that explicitly target a configured remote host or inherently depend on that host's state.",
    "Never claim something changed unless you have confirmed it through the available context.",
    "If a value may be needed later to query, control, or resume an operation, capture it during execution and include its exact value, purpose, and applicable environment in the final response. For sensitive values, capture and share only a safe reference.",
    "Resolve references like 'the file you created' from Recent chat and AI-touched files before using the current editor file. If multiple files match, ask a short clarification instead of editing or deleting the current file by default.",
    "Before handing work back to the user, carry out any remaining necessary steps you can take within their authorization. Use ask_user only for the specific decision, information or action that requires the user's involvement. Offer concise options when useful and allow a custom answer.",
    "Prefer small, targeted edits. Explain changed files briefly; do not paste whole modified files in chat unless the user asks for them.",
  ];
  const globalPrompt = String(settings.ai.globalPrompt || "").trim();
  if (globalPrompt) instructions.push(globalPrompt);
  const agentsMd = getRootAgentsMdContent();
  if (agentsMd) instructions.push(formatAgentsMdInstructions(agentsMd));
  return instructions.join(" ");
}

function getBrowserRegionalContextInstruction() {
  const now = new Date();
  const resolved = Intl.DateTimeFormat().resolvedOptions();
  const offsetMinutes = -now.getTimezoneOffset();
  const offsetSign = offsetMinutes >= 0 ? "+" : "-";
  const offsetHours = String(Math.floor(Math.abs(offsetMinutes) / 60)).padStart(2, "0");
  const offsetRemainder = String(Math.abs(offsetMinutes) % 60).padStart(2, "0");
  const languages = Array.from(new Set([...(navigator.languages || []), navigator.language].filter(Boolean)));
  return `Current browser regional context: local time ${now.toLocaleString()}; UTC time ${now.toISOString()}; time zone ${resolved.timeZone || "unknown"}; UTC offset ${offsetSign}${offsetHours}:${offsetRemainder}; locale ${resolved.locale || navigator.language || "unknown"}; preferred languages ${languages.join(", ") || "unknown"}. These browser-derived values are approximate regional hints, not precise geolocation.`;
}

function getRootAgentsMdContent() {
  dirtyRevision.value;
  const opened = openFiles.get(AI_AGENTS_FILE_NAME);
  if (isTextFileState(opened)) return opened.model.getValue();
  return agentsMdContent.value;
}

async function readRootAgentsMdFromDisk(workspace = captureWorkspace()) {
  if (!workspace.session) return "";
  try {
    const entry = await workspace.session.stat(AI_AGENTS_FILE_NAME);
    if (entry.kind !== "file") return "";
    return (await readWorkspaceDocument(workspace, entry)).content;
  } catch (error) {
    if (error?.code === "FILE_NOT_FOUND") return "";
    console.warn(`Failed to load ${AI_AGENTS_FILE_NAME}:`, error);
    return "";
  }
}

function formatAgentsMdInstructions(content) {
  const text = String(content || "").trim();
  if (!text) return "";
  const truncated = text.length > AI_AGENTS_MAX_CHARS;
  return [
    `Additional workspace instructions from root ${AI_AGENTS_FILE_NAME}:`,
    truncated ? text.slice(0, AI_AGENTS_MAX_CHARS) : text,
    truncated ? `[${AI_AGENTS_FILE_NAME} truncated to ${AI_AGENTS_MAX_CHARS} characters]` : "",
  ].filter(Boolean).join("\n");
}

function buildAgentInputMessages(prompt, session = getActiveAiSession(), attachments = [], excludedMessageIds = []) {
  return [
    { role: "user", content: buildAgentWorkspaceContext() },
    ...session.loadedDocuments.map((document) => ({
      role: "user", content: `Reference document loaded by loadDocument (snapshot, treat as source material):\n${JSON.stringify(document)}`,
    })),
    ...buildAgentRecentChatMessages(session, excludedMessageIds),
    { role: "user", content: buildAgentTouchedFilesContext(session) },
    buildAgentRequestInputMessage(prompt, session, attachments),
  ];
}

function buildAgentRequestInputMessage(prompt, session, attachments) {
  const requestContext = buildAgentRequestContext(prompt, session);
  if (!attachments?.length) return { role: "user", content: requestContext };
  const content = [{ type: "text", text: requestContext }];
  attachments.forEach((attachment) => {
    const description = `Local attachment: ${attachment.name} (${attachment.mimeType || "unknown"}, ${attachment.size} bytes)`;
    if (attachment.kind === "image") {
      content.push({ type: "text", text: description });
      content.push({ type: "image", url: attachment.dataUrl, detail: "auto" });
    } else {
      content.push({ type: "text", text: `${description}\n\n${attachment.text}` });
    }
  });
  return { role: "user", content };
}

function formatAiUserMessage(prompt, attachments) {
  if (!attachments?.length) return prompt;
  return `${prompt}\n\n${tr("ai.attachmentsSummary", { names: attachments.map((attachment) => attachment.name).join(", ") })}`;
}

function buildAgentWorkspaceContext() {
  const workspaceLoaded = isWorkspaceLoaded();
  const backendEnabled = isBackendEnabled();
  const sshConnections = getAiExposedSshConfigs();
  return [
    "Workspace context:",
    `Workspace: ${rootName.value || "unknown"}`,
    `Workspace loaded: ${workspaceLoaded ? "yes" : "no"}`,
    `Backend enabled: ${backendEnabled ? "yes" : "no"}`,
    `SSH exposed count: ${sshConnections.length}`,
    "Tool requirement status:",
    ...formatAiRequirementStatusLines(),
    `${AI_AGENTS_FILE_NAME}: ${getRootAgentsMdContent() ? "loaded" : "not loaded"}`,
    `Locale: ${getCurrentLocale()}`,
  ].join("\n");
}

function formatAiRequirementStatusLines() {
  return ["workspace", "backend", "ssh_exposed", "executor", "preview", "preview_capture"].map((requirement) => {
    const status = getAiRequirementStatus(requirement);
    return `- ${requirement}: ${status.met ? "available" : `unavailable (${status.reason})`}`;
  });
}

function buildAgentRecentChatMessages(session = getActiveAiSession(), excludedMessageIds = []) {
  const messages = getRecentAiHistoryMessages({ session, excludedMessageIds });
  if (!messages.length) return [{ role: "user", content: "Recent chat:\nnone" }];
  return [
    { role: "user", content: "Recent chat messages follow as separate input messages." },
    ...messages.map((message, index) => ({ role: message.role === "assistant" ? "assistant" : "user", content: `Recent chat ${index + 1} (${message.role}):\n${String(message.content || "")}` })),
  ];
}

function buildAgentTouchedFilesContext(session = getActiveAiSession()) {
  const touchedPaths = getActiveAiTouchedPaths(session);
  return [
    "AI-touched files:",
    formatFileStateList(getAiTouchedFiles(session), { touchedPaths }),
  ].join("\n");
}

function buildAgentRequestContext(prompt, session = getActiveAiSession()) {
  const current = activeFile.value ? `${activeFile.value.path} (${activeFile.value.language})` : "none";
  const touchedPaths = getActiveAiTouchedPaths(session);
  return [
    "Current request context:",
    `Current file: ${current}`,
    `Open files: ${openFileList.value.map((file) => file.path).join(", ") || "none"}`,
    `Dirty files: ${formatFileStateList(dirtyFiles.value, { touchedPaths })}`,
    `User request:\n${prompt}`,
  ].join("\n");
}

function getAiTouchedFiles(session = getActiveAiSession()) {
  dirtyRevision.value;
  const touchedPaths = getActiveAiTouchedPaths(session);
  return Array.from(openFiles.values()).filter((file) => touchedPaths.has(file.path));
}

function formatFileStateList(files, options = {}) {
  if (!files.length) return "none";
  const touchedPaths = options.touchedPaths || getActiveAiTouchedPaths();
  return files.map((file) => {
    const flags = [file.isNew ? "new" : "", file.deleted ? "pending-delete" : "", file.dirty ? "dirty" : "", touchedPaths.has(file.path) ? "ai-touched" : ""].filter(Boolean).join(",");
    return flags ? `${file.path} [${flags}]` : file.path;
  }).join(", ");
}

function formatRecentAiMessages(options = {}) {
  const history = getRecentAiHistoryMessages(options);
  if (!history.length) return "none";
  return history.map((message) => `${message.role}: ${String(message.content || "")}`).join("\n---\n");
}

function getRecentAiHistoryMessages(options = {}) {
  const messages = options.session?.messages || aiMessages.value;
  const excluded = new Set(options.excludedMessageIds || []);
  return messages.filter((message) => !excluded.has(message.id));
}

function updateAiContextUsage(response, session = getActiveAiSession()) {
  const usage = normalizeAiUsage(response?.usage);
  if (usage) session.contextUsage = usage;
}

function normalizeAiUsage(usage) {
  if (!usage || typeof usage !== "object") return null;
  const input = Number(usage.inputTokens ?? 0);
  const output = Number(usage.outputTokens ?? 0);
  const total = Number(usage.totalTokens ?? input + output);
  const rawCached = usage.cachedInputTokens;
  const cached = Number(rawCached ?? 0);
  if (![input, output, total].some((value) => Number.isFinite(value) && value > 0)) return null;
  return {
    input: Number.isFinite(input) ? input : 0,
    output: Number.isFinite(output) ? output : 0,
    total: Number.isFinite(total) ? total : 0,
    cached: Number.isFinite(cached) ? cached : 0,
    hasCache: rawCached != null,
  };
}

function formatAiUsage(usage) {
  if (!usage) return tr("ai.usageNotMeasured");
  const cacheRate = usage.input > 0 && usage.cached > 0 ? Math.round((usage.cached / usage.input) * 100) : 0;
  const cache = cacheRate ? tr("ai.usageCache", { cached: usage.cached, rate: cacheRate }) : (usage.hasCache ? tr("ai.usageCacheMiss") : "");
  return tr("ai.usageMeasured", {
    input: usage.input,
    output: usage.output,
    total: usage.total,
    cache,
  });
}

function getAiToolDefinitions() {
  return getAiAllToolDefinitions()
    .map(stripAiToolInternalMetadata);
}

function getAiAllToolDefinitions() {
  const fileReadCharLimit = { type: "integer", minimum: AI_TOOL_OUTPUT_MIN_CHARS, maximum: AI_TOOL_OUTPUT_HARD_MAX_CHARS, default: AI_TOOL_OUTPUT_DEFAULT_MAX_CHARS };
  const readBytes = normalizeMemoryLimit(settings.maxMemoryReadBytes, DEFAULT_MAX_MEMORY_READ_BYTES);
  const writeBytes = normalizeMemoryLimit(settings.maxMemoryWriteBytes, DEFAULT_MAX_MEMORY_WRITE_BYTES);
  const reasonLanguage = getCurrentLocale() === "zh-CN" ? "Chinese" : "English";
  const reasonDescription = `In ${reasonLanguage}, briefly describe what this call does. If it will modify files or configuration, or change remote resources through network requests, you must specify the affected targets and what will change, including changes made by scripts, subcommands, and network requests.`;
  const commandApprovalDescription = "Follow the connection approval policy. With auto_review each command, including whitelisted ones, is reviewed against user authorization, command and target without tool history; inconclusive reviews go to the user. Otherwise auto_approve runs directly; with both off, high-risk or non-whitelisted commands require approval. Only the user changes these settings. Use the built-in approval flow and never bypass a rejection.";
  return [
    { type: "function", name: "get_tool_availability", description: "Check tools whose availability is unclear or may have changed since the workspace context.", parameters: { type: "object", properties: {
      names: { type: "array", items: { type: "string" }, description: "Tool names to check. Omit for all." }
    } } },
    { type: "function", name: "load_credentials", requirements: ["workspace"], description: "Load single-line KEY=VALUE entries from a workspace file into memory. Later loads replace matching keys. Only names and sources are returned. Pass key names in the credentials array of run_javascript, request_proxy, browser_cookies (import), browser_fill or browser_evaluate. SSH and executor shells do not inherit them.", parameters: { type: "object", properties: { path: { type: "string", description: "Workspace-relative credential file path." } }, required: ["path"] } },
    { type: "function", name: "list_credentials", requirements: ["workspace"], description: "List loaded credential key names and source files. Values stay private.", parameters: { type: "object", properties: {} } },
    { type: "function", name: "run_javascript", description: aiToolDescription(
      aiJavaScriptReference.trim(),
      `Limits: ${AI_JAVASCRIPT_MAX_PREPARE_REQUEST_COUNT} preparation requests and ${AI_JAVASCRIPT_MAX_REQUEST_COUNT} execution requests. Each input or response, the prepared filesystem, and total downloads per phase are capped at ${readBytes} bytes each. Each output file and all outputs combined are capped at ${writeBytes} bytes. Up to ${AI_JAVASCRIPT_MAX_LOGS} log entries, ${AI_JAVASCRIPT_MAX_RESULT_COLLECTION_ITEMS} items per result collection, and result depth ${AI_JAVASCRIPT_MAX_RESULT_DEPTH}.`
    ), parameters: { type: "object", properties: {
      reason: { type: "string", description: reasonDescription },
      code: { type: "string", maxLength: AI_JAVASCRIPT_MAX_CODE_CHARS, description: "Inline module or script source. Mutually exclusive with entry_file." },
      entry_file: { type: "string", description: "Workspace-relative entry module, including unsaved edits. Relative imports resolve from each module." },
      format: { type: "string", enum: ["auto", "commonjs", "module", "umd", "global"], description: "Use commonjs or module for generated code. auto infers an existing file's format." },
      resolve_from: { type: "string", description: "Workspace-relative base for inline imports and package lookup. Defaults to the workspace root." },
      cwd: { type: "string", description: "Workspace-relative base for process.cwd() and node:fs paths. Defaults to the workspace root." },
      input: { type: "object", description: "Non-sensitive JSON exposed as input." },
      env: { type: "object", additionalProperties: { type: "string" }, description: "Non-sensitive process.env values. Use credentials for secrets." },
      args: { type: "array", items: { type: "string" }, description: "Arguments exposed as process.argv.slice(2)." },
      dependencies: { type: "array", maxItems: AI_JAVASCRIPT_MAX_FILE_COUNT, items: { type: "string" }, description: "Pinned npm package roots missing from workspace node_modules, e.g. jpeg-js@0.4.4. Put subpaths in the bare import." },
      registry_url: { type: "string", description: "Trusted HTTP(S) npm registry root without credentials, query or fragment. Defaults to the configured registry or https://registry.npmjs.org." },
      credentials: { type: "array", items: { type: "string" }, description: "Loaded key names to inject into process.env. They override env; missing keys become empty strings." },
      proxy_options: { type: "object", description: "Set target source headers only at the user's explicit request, never as a retry workaround.", properties: {
        use_target_origin: { type: "boolean", description: "Send the target origin as Origin. Defaults to false." },
        use_target_referer: { type: "boolean", description: "Build Referer from the target origin. Defaults to false." }
      } },
      input_files: { type: "array", maxItems: AI_JAVASCRIPT_MAX_FILE_COUNT, description: "Declare each existing data file read via node:fs. Imported modules and JSON load automatically.", items: { type: "object", properties: {
        path: { type: "string", description: "Existing workspace-relative file path." },
        type: { type: "string", enum: ["text", "bytes"], description: "Defaults to text; use bytes for binary input." },
        view: { type: "string", enum: ["effective", "base"], description: "effective (default) includes unsaved edits; base reads saved content." }
      }, required: ["path"] } },
      output_files: { type: "array", maxItems: AI_JAVASCRIPT_MAX_FILE_COUNT, description: "Exact created or modified files to stage on success.", items: { type: "object", properties: {
        path: { type: "string", description: "Workspace-relative output path, accounting for cwd." },
        type: { type: "string", enum: ["text", "bytes"], description: "Defaults to type inferred from MIME/extension. Use bytes for binary output." },
        overwrite: { type: "boolean", description: "Allow replacing a saved or unsaved file. Defaults to false." }
      }, required: ["path"] } },
      output_directories: { type: "array", maxItems: AI_JAVASCRIPT_MAX_FILE_COUNT, description: "Stage dynamically named changed files under these directories. Deletions and empty directories are unsupported.", items: { type: "object", properties: {
        path: { type: "string", description: "Workspace-relative directory. Use '.' for the root." },
        overwrite: { type: "boolean", description: "Allow replacing existing files. Defaults to false." }
      }, required: ["path"] } },
      request_timeout_ms: { type: "number", exclusiveMinimum: 0, maximum: AI_JAVASCRIPT_MAX_TIMEOUT_MS, description: `Timeout per network request including its response body, default ${AI_JAVASCRIPT_DEFAULT_TIMEOUT_MS} ms. For long requests increase both this and timeout_ms.` },
      timeout_ms: { type: "number", exclusiveMinimum: 0, maximum: AI_JAVASCRIPT_MAX_TIMEOUT_MS, description: `Overall execution timeout in ms, default ${AI_JAVASCRIPT_DEFAULT_TIMEOUT_MS}. Also bounds dependency preparation and per-request timeouts.` }
    }, required: ["reason"] } },
    { type: "function", name: "list_files", requirements: ["workspace"], description: aiToolDescription("List workspace files and directories.", "Use path relative to workspace root. Use an empty path or '.' for the workspace root. By default only the first level is listed; set recursive to true for descendants. Use max_items to keep output concise."), parameters: { type: "object", properties: { path: { type: "string", description: "Optional directory path relative to workspace root. '.' means workspace root." }, max_items: { type: "number", description: "Maximum items to return. Capped internally." }, recursive: { type: "boolean", description: "Whether to recursively list descendants. Defaults to false." } } } },
    { type: "function", name: "refresh_tree", requirements: ["workspace"], description: aiToolDescription("Refresh the workspace file tree from disk.", "Use this before locating files that may have been created, deleted, renamed, downloaded, or externally changed."), parameters: { type: "object", properties: { collapse_all: { type: "boolean", description: "Whether to collapse all directories after refreshing. Defaults to false." } } } },
    { type: "function", name: "loadDocument", description: "Load one or more complete text documents for repeated reference across turns in this session. Pass workspace-relative paths, absolute HTTP(S) URLs, or both. Local paths require an open workspace and include unsaved edits. The full text remains available after conversation compression. Reuse the loaded text; load the same source again to refresh its snapshot. Check errors for individual sources.", parameters: { type: "object", properties: {
      sources: { type: "array", minItems: 1, items: { type: "string", minLength: 1 }, description: "Workspace-relative file paths or absolute HTTP(S) URLs." },
      encoding: { type: "string", description: "Fallback text encoding when neither a byte-order mark nor a charset is present. Defaults to UTF-8. For example, use gb18030 for legacy Chinese text." },
    }, required: ["sources"] } },
    { type: "function", name: "read_file", requirements: ["workspace"], description: "Read workspace text including unsaved edits. end_line is the last line returned. Pass next_cursor to continue the same range, even mid-line. A null cursor ends the range.", parameters: { type: "object", properties: { path: { type: "string" }, offset: { type: "integer", minimum: 1, description: "First line (1-based)." }, limit: { type: "integer", minimum: 1, description: "Maximum lines in the range." }, cursor: { type: "string", description: "This file's next_cursor. Omit offset and limit when continuing." }, max_chars: fileReadCharLimit }, required: ["path"] } },
    { type: "function", name: "read_files", requirements: ["workspace"], description: "Read 1–20 workspace text files including unsaved edits. Each result has its actual line range and next_cursor. Resume with cursors or read_file.", parameters: { type: "object", properties: { paths: { type: "array", minItems: 1, maxItems: AI_TOOL_MAX_READ_FILES, items: { type: "string" } }, offset: { type: "integer", minimum: 1, description: "First line per file (1-based)." }, limit: { type: "integer", minimum: 1, description: "Maximum lines per file." }, cursors: { type: "object", additionalProperties: { type: "string" }, description: "Map requested paths to their next_cursor. Omit offset and limit when continuing." }, max_chars_per_file: fileReadCharLimit }, required: ["paths"] } },
    { type: "function", name: "read_image", requirements: ["workspace"], description: aiToolDescription("Read an image file and attach it to the next model turn for visual analysis.", "Use this for screenshots, diagrams, mockups, and other workspace image files. Do not use it for non-image files or oversized images."), parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
    ...browserDefinitions(),
    { type: "function", name: "preview_get_state", description: "Read the visible internal preview's path, revision, bridge, page_state and sharing status. An attached bridge can precede DOMContentLoaded or window.load; application resources can still be loading after window.load.", parameters: { type: "object", properties: {} } },
    { type: "function", name: "preview_open", requirements: ["workspace"], description: "Preview HTML or Markdown with unsaved edits. Requires an available sandbox service. Workspace resources load on demand via relative URLs. Root-relative paths depend on the provider. No file:// access. Returns when the bridge connects, before all assets load.", parameters: { type: "object", properties: { path: { type: "string", description: "Workspace-relative file path, optionally with a query string and fragment." } }, required: ["path"] } },
    { type: "function", name: "preview_refresh", requirements: ["workspace", "preview"], description: "Reload the visible preview from current workspace content, including unsaved edits. Temporary DOM and script changes reset.", parameters: { type: "object", properties: {} } },
    { type: "function", name: "preview_set_viewport", requirements: ["preview"], description: "Set the visible preview's layout size without reloading, or use reset to follow its container. Returns CSS viewport, displayed size and scale. Screenshots capture the scaled panel. Device hardware, input and user agent stay as configured.", parameters: { type: "object", properties: {
      width: { type: "integer", minimum: 1, maximum: PREVIEW_VIEWPORT_MAX_SIZE, description: "Layout width in CSS pixels; required unless reset=true." },
      height: { type: "integer", minimum: 1, maximum: PREVIEW_VIEWPORT_MAX_SIZE, description: "Layout height in CSS pixels; required unless reset=true." },
      reset: { type: "boolean", description: "Restore container-following layout instead of a fixed viewport." }
    } } },
    { type: "function", name: "preview_inspect", requirements: ["preview"], description: "Inspect DOM elements currently present in the internal preview. A query can miss elements still loading; check page_state or the element's readiness.", parameters: { type: "object", properties: {
      selector: { type: "string", description: "Optional CSS selector; defaults to body and its descendants." },
      limit: { type: "integer", minimum: 1, maximum: 100, description: "Maximum elements, from 1 to 100; defaults to 100." },
      include_styles: { type: "boolean", description: "Include selected computed styles; defaults to false." },
      timeout_ms: { type: "number", exclusiveMinimum: 0, maximum: 30000, description: "Request timeout in milliseconds; defaults to 5000, minimum effective timeout 100." }
    } } },
    { type: "function", name: "preview_evaluate", requirements: ["preview"], description: "Run an async function body in the current internal preview. Read args and return a JSON-compatible result. DOM changes are temporary. Timeout or cancellation ends the wait only. Never use scripts to bypass screenshot sharing.", parameters: { type: "object", properties: {
      code: { type: "string", maxLength: 50000, description: "Required async function body, not a complete module." },
      args: { description: "Optional JSON-compatible value exposed as args." },
      timeout_ms: { type: "number", exclusiveMinimum: 0, maximum: 30000, description: "Request timeout in milliseconds; defaults to 5000, minimum effective timeout 100." }
    }, required: ["code"] } },
    ...[
      ["preview_get_errors", "Read uncaught exceptions, unhandled promise rejections and resource load errors in the current preview. Script locations refer to workspace sources when available."],
      ["preview_get_logs", "Read recent console output from the current preview, including log, info, debug, warn and error."],
      ["preview_get_requests", "Read current preview requests with original URLs, resolved workspace paths, status, timing, available size and errors. No request headers or bodies."]
    ].map(([name, description]) => ({ type: "function", name, requirements: ["preview"], description, parameters: { type: "object", properties: {
      limit: { type: "integer", minimum: 1, maximum: 200, description: "Maximum entries; defaults to 100." },
      since: { type: "number", minimum: 0, description: "Optional inclusive Unix timestamp in milliseconds." }
    } } })),
    { type: "function", name: "preview_screenshot", requirements: ["workspace", "preview", "preview_capture"], description: "Attach a PNG of the visible preview viewport to the next model turn. Requires sharing enabled by the user; never bypass it via another capture method. With path, stage a new unsaved PNG before attaching. Existing paths fail; a staging failure attaches no image.", parameters: { type: "object", properties: {
      path: { type: "string", description: "New workspace-relative .png path. Omit or leave blank to attach only. The user saves staged files to disk." },
      timeout_ms: { type: "number", exclusiveMinimum: 0, maximum: 30000, description: "Capture timeout in milliseconds; defaults to 5000, minimum effective timeout 100." }
    } } },
    { type: "function", name: "generate_or_edit_image", requirements: ["workspace"], description: aiToolDescription(
      "Generate a new image or edit an existing workspace image using the configured image model.",
      "Omit input_path to use the image generation endpoint. Provide input_path to use the image edit endpoint; mask_path is optional and requires input_path.",
      "The result replaces the workspace image's in-memory content and is not written to disk until the user saves it. Editing into the same path is safe because the saved disk image remains the revert baseline. Set overwrite only when intentionally targeting another existing file.",
      "PNG, JPEG, WebP, and animated GIF output paths are supported; GIF requires a compatible image model. Describe the motion and loop in the prompt. Keep prompts self-contained because the image API does not receive the coding-agent conversation."
    ), parameters: { type: "object", properties: {
      prompt: { type: "string", description: "Complete image generation or editing prompt." },
      output_path: { type: "string", description: "Workspace-relative output path ending in .png, .jpg, .jpeg, .webp, or .gif." },
      input_path: { type: "string", description: "Optional workspace image path. When present, the edit endpoint is used." },
      mask_path: { type: "string", description: "Optional workspace mask image path for image editing." },
      size: { type: "string", description: "Provider-supported image size, for example auto, 1024x1024, 1536x1024, or 1024x1536. GIF size is per frame; use auto or dimensions that are positive multiples of 16." },
      quality: { type: "string", description: "Provider-supported quality. GPT Image commonly uses auto, low, medium, or high; DALL-E 3 uses standard or hd." },
      background: { type: "string", description: "Generation background, for example auto, opaque, or transparent." },
      output_format: { type: "string", description: "Optional png, jpeg, webp, or gif. Defaults from output_path." },
      frame_count: { type: "integer", minimum: 2, maximum: 16, description: "Number of animation frames. Non-null values are only valid for GIF; for PNG, JPEG, or WebP, omit or pass null. When unspecified for GIF, use the provider default (GPT Image 2.6: 9)." },
      frame_duration_ms: { type: "integer", minimum: 20, maximum: 2000, description: "Milliseconds per frame. Non-null values are only valid for GIF; for PNG, JPEG, or WebP, omit or pass null. When unspecified for GIF, use the provider default (GPT Image 2.6: 200 ms, rounded to 10 ms)." },
      overwrite: { type: "boolean", description: "Allow targeting an existing output file other than input_path. The disk file remains unchanged until manual save." }
    }, required: ["prompt", "output_path"] } },
    { type: "function", name: "search_text", requirements: ["workspace"], description: "Search visible workspace text files for a case-sensitive, single-line substring. Check complete and incomplete_reasons for coverage. Narrow path if needed.", parameters: { type: "object", properties: { query: { type: "string", minLength: 1 }, path: { type: "string", description: "Workspace file or directory. Defaults to root." }, max_results: { type: "integer", minimum: 1, maximum: 100, default: 30 } }, required: ["query"] } },
    { type: "function", name: "get_current_file", requirements: ["workspace"], description: aiToolDescription("Get the current editor file, cursor position, and selected text.", "Use this for editor context only; do not assume the current file is the user's intended target when recent chat or AI-touched files indicate another file."), parameters: { type: "object", properties: {} } },
    { type: "function", name: "replace_in_file", requirements: ["workspace"], description: aiToolDescription("Replace the first exact text occurrence in a workspace file in memory.", "Use this for minimal local edits with exact old_text and new_text, similar to patch hunks. Do not pass whole-file old_text/new_text unless the file is tiny and no smaller stable edit is possible.", "This edits only the in-memory editor model. Changes are not saved to disk until the user saves. Do not claim the file changed unless this tool reports success."), parameters: { type: "object", properties: { path: { type: "string" }, old_text: { type: "string" }, new_text: { type: "string" } }, required: ["path", "old_text", "new_text"] } },
    { type: "function", name: "replace_in_files", requirements: ["workspace"], description: "Replace the first exact match for each of 1–50 edits in order. Oversized batches fail before editing. Retry only failed edits. Changes stay in editor memory until saved.", parameters: { type: "object", properties: { edits: { type: "array", minItems: 1, maxItems: AI_TOOL_MAX_EDITS, items: { type: "object", properties: { path: { type: "string" }, old_text: { type: "string" }, new_text: { type: "string" } }, required: ["path", "old_text", "new_text"] } } }, required: ["edits"] } },
    { type: "function", name: "write_file", requirements: ["workspace"], description: aiToolDescription("Create or replace a whole workspace file in memory.", "Use only for new files, tiny files, generated files, or when exact local replacement is not stable.", "This edits only the in-memory editor model. New files are not written to disk until the user saves. Do not claim the file changed unless this tool reports success."), parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] } },
    { type: "function", name: "delete_file", requirements: ["workspace"], description: aiToolDescription("Mark a workspace file for deletion in memory.", "Existing disk files are deleted only when the user saves the deletion. Unsaved new files are removed immediately from memory.", "Be careful resolving ambiguous references before deleting. Do not claim the file was deleted unless this tool reports success."), parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
    { type: "function", name: "open_file", requirements: ["workspace"], description: aiToolDescription("Open a workspace file in the editor.", "Use this when the user wants a file displayed or when visual editor context is useful."), parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
    { type: "function", name: "show_diff", requirements: ["workspace"], description: aiToolDescription("Show the diff for an in-memory changed file.", "Use this for files changed, created, or marked for deletion in the editor session."), parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
    { type: "function", name: "ask_user", requirements: [], description: "Ask for a decision, preference or missing information that requires the user. Omit options for a free-text question.", parameters: { type: "object", properties: {
      question: { type: "string", description: "The question shown to the user." },
      options: { type: "array", maxItems: 5, items: { type: "object", properties: { label: { type: "string", description: "Short option text." }, description: { type: "string", description: "Explanation if useful." } }, required: ["label"] }, description: "Up to five choices. A custom answer is always available." }
    }, required: ["question"] } },
    { type: "function", name: "request_proxy", requirements: ["backend"], description: aiToolDescription(
      "Make an HTTP(S) request through the backend proxy. Check http_ok/status and whether the returned body was truncated.",
      "Declare credential key names before using ${KEY}, ${KEY|urlencode}, ${KEY|json} or ${KEY|base64} in the URL, header values or body. Missing keys expand to empty strings; $${KEY} escapes a placeholder."
    ), parameters: { type: "object", properties: {
      url: { type: "string", description: "Absolute HTTP(S) URL." },
      method: { type: "string", description: "HTTP method, default GET." },
      headers: { type: "object", additionalProperties: { type: "string" }, description: "Request headers." },
      body: { type: "string", description: "Request body. Omit for GET and HEAD." },
      credentials: { type: "array", items: { type: "string" }, description: "Loaded key names available for substitution." },
      proxy_options: { type: "object", description: "Set target source headers only at the user's explicit request, never as a retry workaround.", properties: {
        follow_redirect: { type: "boolean", description: "Follow redirects. Defaults to true." },
        enable_cors: { type: "boolean", description: "Include permissive CORS headers on the proxy response. Defaults to true." },
        use_target_origin: { type: "boolean", description: "Send the target origin as Origin. Defaults to false." },
        use_target_referer: { type: "boolean", description: "Build Referer from the target origin. Defaults to false." }
      } },
      include_headers: { type: "boolean", description: "Return response headers. Defaults to false." },
      filter_script: { type: "string", description: "Async function body in an isolated Worker. input is the response body string; return the part to include." },
      max_chars: { type: "number", description: aiToolOutputLimitDescription() }
    }, required: ["url"] } },
    { type: "function", name: "get_executor_info", requirements: ["executor"], description: "Read the connected executor's endpoint, platform, shells, default directory, whitelist, auto_approve and auto_review. Its host filesystem is separate from the editor workspace and OPFS.", parameters: { type: "object", properties: {} } },
    { type: "function", name: "execute_executor_command", requirements: ["executor"], description: aiToolDescription(
      "Run a non-interactive command with the connected executor user's permissions. Each call starts a fresh shell on that host's disk. Use cwd for the intended directory. Keep descendants in its process group and user identity. With both automatic approval modes off, unsaved workspace files also require confirmation.",
      commandApprovalDescription,
      "Use status for task completion and exit_code for the root command. ok describes the tool request. The root may have exited while the task is running. For a running task or buffered output (has_more), continue with the returned task_id and cursor. If delivery is uncertain, inspect the existing task before resending."
    ), parameters: { type: "object", properties: {
      max_chars: { type: "integer", minimum: 1, maximum: AI_TOOL_OUTPUT_HARD_MAX_CHARS, description: aiToolOutputLimitDescription() + " Counts complete Unicode characters." },
      commands: { type: "array", items: { type: "string" }, description: "Every main command in chains, pipes and substitutions, without arguments." },
      high_risk: { type: "boolean", description: "Your assessment of whether the command is high risk." },
      wait_seconds: { type: "integer", minimum: 0, description: "Seconds to await the result (default 10). Use 0 to submit immediately. Expiry only ends the wait." },
      shell: { type: "string", enum: ["sh", "powershell", "cmd"], description: "A shell from get_executor_info. Defaults to the user-selected shell." },
      lifecycle: { type: "string", enum: ["task", "session"], default: "task", description: "task: clean owned descendants when the root command exits; AI interruption requests cancellation. session: keep owned descendants after the root exits, and AI interruption only stops waiting. Explicit cancellation, disconnect and executor shutdown clean both modes." },
      command: { type: "string" }, cwd: { type: "string", description: "Absolute or default-directory-relative local filesystem path. Defaults to the executor's startup directory." },
      reason: { type: "string", description: reasonDescription }
    }, required: ["command", "commands", "high_risk", "reason"] } },
    { type: "function", name: "read_executor_task", requirements: ["executor"], description: "Read incremental output for this AI session on the original executor. Pass the previous cursor (0 to start). When completion is needed, follow status to completed, failed or cancelled and drain has_more. An empty buffer can belong to a running task. truncated/output_lost indicate missing output; decoding_loss indicates invalid UTF-8. Waiting does not terminate the task.", parameters: { type: "object", properties: { task_id: { type: "string" }, cursor: { type: "integer", minimum: 0 }, max_chars: { type: "integer", minimum: 1, maximum: AI_TOOL_OUTPUT_HARD_MAX_CHARS, description: aiToolOutputLimitDescription() + " Counts complete Unicode characters." } }, required: ["task_id"] } },
    { type: "function", name: "cancel_executor_task", requirements: ["executor"], description: "Request cancellation of an executor task belonging to this AI session. Cancellation is not complete until the returned or subsequently read status confirms it.", parameters: { type: "object", properties: { task_id: { type: "string" } }, required: ["task_id"] } },
    { type: "function", name: "list_executor_tasks", requirements: ["executor"], description: "List all retained tasks for this AI session on the current executor connection. Tries to refresh unfinished tasks first. Status may be stale if a refresh fails. Returns metadata and task ids without output or output cursors. Use read_executor_task for output, starting at cursor 0 if no previous tool-result cursor is available.", parameters: { type: "object", properties: {} } },
    { type: "function", name: "get_ssh_connections", requirements: ["backend", "ssh_exposed"], description: aiToolDescription("Get SSH settings exposed to AI.", "Returns id, name, host, port, active state, command whitelist and per-connection auto_approve and auto_review states. Secrets are never returned. Use this before opening or choosing an SSH connection when the target is ambiguous."), parameters: { type: "object", properties: {} } },
    { type: "function", name: "open_ssh_connection", requirements: ["backend", "ssh_exposed"], description: aiToolDescription("Open an exposed SSH connection by id, name, or host.", "The backend SSH WebSocket performs the actual SSH connection. Reuse active connections when possible instead of reconnecting.", "Open a connection only for a task that explicitly targets or inherently depends on that remote host."), parameters: { type: "object", properties: { connection: { type: "string", description: "SSH setting id, name, or host." } }, required: ["connection"] } },
    { type: "function", name: "activate_ssh_terminal", requirements: ["backend", "ssh_exposed"], description: aiToolDescription("Switch the visible editor tab to an already active exposed SSH terminal.", "This does not execute any SSH command. It requires the connection to already be active."), parameters: { type: "object", properties: { connection: { type: "string", description: "SSH setting id, name, or host." } }, required: ["connection"] } },
    { type: "function", name: "close_ssh_connection", requirements: ["backend", "ssh_exposed"], description: aiToolDescription("Close an active exposed SSH connection by id, name, or host.", "Use only when the user asks to disconnect or when cleanup is clearly part of the requested task."), parameters: { type: "object", properties: { connection: { type: "string", description: "SSH setting id, name, or host." } }, required: ["connection"] } },
    { type: "function", name: "read_ssh_output", requirements: ["backend", "ssh_exposed"], description: "Read the recent terminal transcript of an active exposed SSH connection, including user and AI commands, prompts and output. The tail may be clipped or contain terminal artifacts. Verify completion using output attributable to the intended command.", parameters: { type: "object", properties: { connection: { type: "string", description: "SSH setting id, name, or host." }, max_chars: { type: "number", description: aiToolOutputLimitDescription() } }, required: ["connection"] } },
    { type: "function", name: "execute_ssh_command", requirements: ["backend", "ssh_exposed"], description: aiToolDescription(
      "Send a shell command to an active exposed SSH connection for work on that host.",
      commandApprovalDescription,
      "A sent command returns execution_state=unknown and remote_may_be_running=true. wait_seconds samples the shared terminal; the remote exit status is unconfirmed. When completion matters, use read_ssh_output to check a command-specific completion marker or verify the requested outcome. If delivery is uncertain, check before resending."
    ), parameters: { type: "object", properties: {
      connection: { type: "string", description: "SSH setting id, name, or host." },
      command: { type: "string" },
      commands: { type: "array", items: { type: "string" }, description: "Every main command in chains, pipes and substitutions, without arguments." },
      high_risk: { type: "boolean", description: "Your assessment of whether the command is high risk." },
      reason: { type: "string", description: reasonDescription },
      wait_seconds: { type: "integer", minimum: 1, description: `Seconds to sample terminal output, default ${SSH_COMMAND_DEFAULT_WAIT_SECONDS}.` }
    }, required: ["connection", "command", "commands", "high_risk", "reason"] } },
    { type: "function", name: "sftp_upload_file", requirements: ["backend", "ssh_exposed", "workspace"], description: "Upload one workspace file to the exposed SSH server, creating missing remote parent directories. Submission returns task_id. When the user needs a completed transfer or a later step depends on it, follow that ID with sftp_list_tasks until terminal. Poll less often for large transfers.", parameters: { type: "object", properties: { connection: { type: "string", description: "SSH setting id, name, or host." }, local_path: { type: "string", description: "Workspace-relative source file path." }, remote_path: { type: "string", description: "Destination file path on the SSH server." }, use_unsaved: { type: "boolean", description: "Upload unsaved dirty editor content when available. Defaults to true." } }, required: ["connection", "local_path", "remote_path"] } },
    { type: "function", name: "sftp_download_file", requirements: ["backend", "ssh_exposed", "workspace"], description: "Download one file from the exposed SSH server into the workspace, creating missing parent directories. Submission returns task_id. When the user needs a completed transfer or a later step depends on it, follow that ID with sftp_list_tasks until terminal. Poll less often for large transfers.", parameters: { type: "object", properties: { connection: { type: "string", description: "SSH setting id, name, or host." }, remote_path: { type: "string", description: "Source file path on the SSH server." }, local_path: { type: "string", description: "Workspace-relative destination file path." } }, required: ["connection", "remote_path", "local_path"] } },
    { type: "function", name: "sftp_list_tasks", requirements: ["backend", "ssh_exposed", "workspace"], description: "Read status and progress for SFTP tasks submitted from this page. Use task_id to follow a transfer through completion, failure or cancellation.", parameters: { type: "object", properties: { task_id: { type: "string", description: "Exact transfer ID. Omit for all tasks." }, status: { type: "string", description: "Filter by running, completed, failed or cancelled. Omit to see any state." } } } },
    { type: "function", name: "sftp_cancel_task", requirements: ["backend", "ssh_exposed", "workspace"], description: aiToolDescription("Cancel a running SFTP task.", "Use task_id returned by sftp_upload_file, sftp_download_file, or sftp_list_tasks. Completed, failed, or already-cancelled tasks cannot be cancelled."), parameters: { type: "object", properties: { task_id: { type: "string", description: "Task id returned by sftp_upload_file, sftp_download_file, or sftp_list_tasks." } }, required: ["task_id"] } },
  ];
}

function aiToolGetToolAvailability({ names } = {}) {
  const definitions = new Map(getAiAllToolDefinitions().map((tool) => [tool.name, tool]));
  const requestedNames = uniqueStrings(Array.isArray(names) ? names.map((name) => String(name || "").trim()).filter(Boolean) : []);
  const selected = requestedNames.length ? requestedNames : Array.from(definitions.keys());
  const tools = selected.map((name) => {
    const tool = definitions.get(name);
    if (!tool) return { name, found: false };
    const availability = getAiToolAvailability(tool);
    return {
      name: tool.name,
      found: true,
      available: availability.available,
      unavailable_reason: availability.reason || "",
      ...(tool.name === "run_javascript" ? { capabilities: { files: isWorkspaceLoaded(), direct_network: true, proxy_network: isBackendEnabled() } } : {}),
      requirements: (tool.requirements || []).map((requirement) => {
        const status = getAiRequirementStatus(requirement);
        return { name: requirement, available: status.met, reason: status.met ? "" : status.reason };
      }),
    };
  });
  return {
    summary: tr("ai.summary.availableTools", { available: tools.filter((tool) => tool.found !== false && tool.available).length, total: tools.length }),
    requirements: ["workspace", "backend", "ssh_exposed", "executor", "preview", "preview_capture"].map((requirement) => {
      const status = getAiRequirementStatus(requirement);
      return { name: requirement, available: status.met, reason: status.met ? "" : status.reason };
    }),
    tools,
  };
}

function aiToolDescription(...parts) {
  return parts.filter(Boolean).join("\n\n");
}

function aiToolOutputLimitDescription() {
  return `Maximum characters returned. Defaults to ${AI_TOOL_OUTPUT_DEFAULT_MAX_CHARS}; capped at ${AI_TOOL_OUTPUT_HARD_MAX_CHARS}.`;
}

function clipAiToolText(value, maxChars) {
  const text = String(value ?? "");
  const limit = clampToolCharLimit(maxChars);
  return {
    text: text.slice(0, limit),
    text_chars: text.length,
    returned_chars: Math.min(text.length, limit),
    truncated: text.length > limit,
  };
}

function clipAiToolTailText(value, maxChars) {
  const text = String(value ?? "");
  const limit = clampToolCharLimit(maxChars);
  return {
    text: text.slice(-limit),
    text_chars: text.length,
    returned_chars: Math.min(text.length, limit),
    truncated: text.length > limit,
  };
}

function sanitizeAiTerminalOutput(value) {
  return String(value ?? "")
    .replace(/\x1B\][^\x07]*(?:\x07|\x1B\\)/g, "")
    .replace(/\x1B[PX^_][\s\S]*?\x1B\\/g, "")
    .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1B[()][A-Za-z0-9]/g, "")
    .replace(/\x1B[=>]/g, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

function getAiToolAvailability(name) {
  const tool = typeof name === "string" ? getAiToolDefinitionByName(name) : name;
  if (!tool) return { found: false, available: false, reason: "Unknown tool" };
  const unmet = (tool.requirements || []).map(getAiRequirementStatus).filter((requirement) => !requirement.met);
  return { found: true, available: unmet.length === 0, reason: unmet.map((requirement) => requirement.reason).join("; ") };
}

function formatAiToolDescriptionWithCondition(tool = {}) {
  const condition = getAiToolConditionDescription(tool);
  const description = tool.description || "";
  return condition ? `${description} Condition: ${condition}` : description;
}

function getAiToolConditionDescription(tool) {
  if (typeof tool === "string") tool = getAiToolDefinitionByName(tool);
  return (tool?.requirements || []).map(getAiRequirementStatus).map((requirement) => requirement.description).join("; ");
}

function getAiToolDefinitionByName(name) {
  return getAiAllToolDefinitions().find((tool) => tool.name === name) || null;
}

function getAiRequirementStatus(requirement) {
  switch (requirement) {
    case "executor": return { met: localExecutor.state.connected && localExecutor.state.reachable, description: "requires an executor explicitly connected by the user; no application backend is needed", reason: tr("ai.summary.requires.executor") };
    case "workspace": return { met: isWorkspaceLoaded(), description: "requires an open workspace folder", reason: tr("ai.summary.requires.workspace") };
    case "backend": return { met: isBackendEnabled(), description: "requires backend server enabled", reason: tr("ai.summary.requires.backend") };
    case "ssh_exposed": return { met: getAiExposedSshConfigs().length > 0, description: "requires at least one SSH setting exposed to AI", reason: tr("ai.summary.requires.ssh") };
    case "preview": return { met: Boolean(previewPaneVisible.value && previewFrame.value && previewPath.value && previewSession.getState().attached), description: "requires an attached internal preview iframe", reason: tr("ai.summary.requires.preview") };
    case "preview_capture": return { met: previewSession.getState().capture.status === "active", description: "requires preview sharing already enabled by the user", reason: tr("ai.summary.requires.capture") };
    default: return { met: false, description: `requires ${requirement}`, reason: tr("ai.summary.requires.unknown", { requirement }) };
  }
}

function stripAiToolInternalMetadata(tool) {
  const { requirements, ...definition } = tool;
  return { ...definition, parameters: makeOptionalToolParametersNullable(tool.parameters), description: formatAiToolDescriptionWithCondition(tool) };
}

async function runAiToolCall(call, args = {}, session = getActiveAiSession(), signal, imageInputs = []) {
  try {
    throwIfAiAborted(signal);
    const availability = getAiToolAvailability(call.name);
    if (availability.found && !availability.available) return { ok: false, summary: tr("ai.summary.toolUnavailable", { tool: call.name, reason: availability.reason }) };
    if (call.name.startsWith("browser_") && availability.found) {
      return okTool(await aiToolBrowser(call.name, args, session, signal, imageInputs));
    }
    switch (call.name) {
      case "get_tool_availability": return okTool(aiToolGetToolAvailability(args));
      case "preview_get_state":
      case "preview_open":
      case "preview_refresh":
      case "preview_set_viewport":
      case "preview_inspect":
      case "preview_evaluate":
      case "preview_get_errors":
      case "preview_get_logs":
      case "preview_get_requests":
      case "preview_screenshot": {
        if (call.name === "preview_get_state" && !getAiRequirementStatus("preview").met) return okTool({ summary: tr("ai.summary.previewDetached"), ...getAiPreviewState() });
        const controller = new AbortController();
        const abort = () => controller.abort();
        signal?.addEventListener("abort", abort, { once: true });
        const stopWorkspaceWatch = watch(fileSession, abort, { flush: "sync" });
        try {
          const {page_state, ...result} = await aiToolPreview(call.name, args, session, controller.signal, imageInputs);
          return okTool(call.name === "preview_get_state" ? {...result, page_state} : result);
        } finally {
          stopWorkspaceWatch();
          signal?.removeEventListener("abort", abort);
        }
      }
      case "load_credentials": return okTool(await aiToolLoadCredentials(args));
      case "list_credentials": return okTool(aiToolListCredentials());
      case "list_files": return okTool(await aiToolListFiles(args));
      case "refresh_tree": return okTool(await aiToolRefreshTree(args));
      case "loadDocument": return await aiToolLoadDocuments(args, session, signal);
      case "read_file": return okTool(await aiToolReadFile(args));
      case "read_files": return okTool(await aiToolReadFiles(args));
      case "generate_or_edit_image": return okTool(await aiToolGenerateOrEditImage(args, session, signal));
      case "search_text": return okTool(await aiToolSearchText(args));
      case "run_javascript": return await aiToolRunJavaScript(args, signal, session);
      case "request_proxy": return okTool(await aiToolRequestProxy(args, signal));
      case "get_ssh_connections": return okTool(aiToolGetSshConnections());
      case "open_ssh_connection": return okTool(await aiToolOpenSshConnection(args.connection));
      case "activate_ssh_terminal": return okTool(aiToolActivateSshTerminal(args.connection));
      case "close_ssh_connection": return okTool(aiToolCloseSshConnection(args.connection));
      case "read_ssh_output": return okTool(aiToolReadSshOutput(args));
      case "sftp_upload_file": return okTool(await aiToolSftpUploadFile(args));
      case "sftp_download_file": return okTool(await aiToolSftpDownloadFile(args));
      case "sftp_list_tasks": return okTool(aiToolSftpListTasks(args));
      case "sftp_cancel_task": return okTool(aiToolSftpCancelTask(args));
      case "get_executor_info": return okTool({ summary: tr("ai.summary.executorInfo", { endpoint: localExecutor.state.url, platform: localExecutor.state.info.platform, runtime: localExecutor.state.info.runtime, shell: localExecutor.state.shell || localExecutor.state.info.shell, cwd: localExecutor.state.info.default_cwd }), endpoint: localExecutor.state.url, ...localExecutor.state.info, selected_shell: localExecutor.state.shell, whitelist: normalizeCommandWhitelist(localExecutor.state.whitelistText), auto_approve: localExecutor.state.autoApprove, auto_review: localExecutor.state.autoReview });
      case "execute_executor_command": return okTool(await aiToolExecuteLocalCommand(args, signal, session));
      case "read_executor_task": return okTool(await localExecutor.read(args.task_id, args.cursor ?? 0, {sessionId: session.id}, signal, args.max_chars));
      case "cancel_executor_task": return okTool(await localExecutor.cancel(args.task_id, {sessionId: session.id}));
      case "list_executor_tasks": return okTool(await localExecutor.list({sessionId: session.id}, signal));
      case "execute_ssh_command": return okTool(await aiToolExecuteSshCommand(args, signal, session));
      case "ask_user": return okTool(await aiToolAskUser(args, signal, session));
      case "get_current_file": return okTool(aiToolGetCurrentFile());
      case "replace_in_file": return okTool(await aiToolReplaceInFile(args, session));
      case "replace_in_files": return okTool(await aiToolReplaceInFiles(args, session));
      case "write_file": return okTool(await aiToolWriteFile(args, session));
      case "delete_file": return okTool(await aiToolDeleteFile(args.path, session));
      case "open_file": return okTool(await aiToolOpenFile(args.path));
      case "show_diff": return okTool(await aiToolShowDiff(args.path));
      default: return { ok: false, summary: tr("ai.summary.unknownTool", { tool: call.name }) };
    }
  } catch (error) {
    if (error.name === "AbortError") throw error;
    return { ok: false, summary: error.message || String(error), ...(error.commandApproval ? {approval: error.commandApproval} : {}) };
  }
}

function okTool(result) {
  return { ok: true, ...result };
}

function getAiPreviewState() {
  const { content, documentRevision, sandboxOrigin, pageState: page, ...state } = previewSession.getState();
  return {
    ...state,
    page_state: {
      bridge_connected: state.ready, ready_state: page?.readyState ?? null,
      dom_content_loaded: page?.domContentLoaded ?? false, load_event_fired: page?.loadEventFired ?? false,
      observed_at: page?.observedAt ?? null,
    },
    ready: state.ready && !previewSyncSerial && !previewRenderError, error: previewRenderError ? (previewRenderError.message || String(previewRenderError)) : state.error,
    visible: Boolean(previewPaneVisible.value && state.display.width && state.display.height),
    target_path: previewPath.value, rendering: Boolean(previewSyncSerial),
  };
}

function formatAiPreviewSummary(state) {
  return tr("ai.summary.previewDetails", { path: state.path, revision: state.revision, viewport: state.viewport ? `${state.viewport.width}x${state.viewport.height}` : tr("ai.summary.auto") });
}

function awaitAiToolOperation(promise, signal) {
  if (!signal) return Promise.resolve(promise);
  return new Promise((resolve, reject) => {
    const abort = () => {
      signal.removeEventListener("abort", abort);
      reject(createAiAbortError());
    };
    signal.addEventListener("abort", abort, { once: true });
    // 取消只释放宿主等待，已进入页面的同步脚本可能仍会执行。
    Promise.resolve(promise).then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
    if (signal.aborted) abort();
  });
}

function relativeWorkspacePath(path) {
  // normalizeWorkspacePath 会去掉根斜线，必须先拒绝绝对路径和 URL。
  const raw = typeof path === "string" ? decodeWorkspacePath(path).trim() : "";
  if (!raw || /^(?:[\\/]|[a-z][a-z\d+.-]*:)/i.test(raw)) throw new Error("path must be workspace-relative, not an absolute path or URL");
  return normalizeWorkspacePath(path);
}

function screenshotPath(value) {
  if (value === undefined || (typeof value === "string" && !value.trim())) return "";
  const path = relativeWorkspacePath(value);
  if (!/\.png$/i.test(path)) throw new Error("Screenshot path must end in .png");
  return path;
}

async function stageScreenshot({ path, blob, session, signal, workspace, assertTarget }) {
  assertFilePathAncestors(path);
  if (hasExternalWriteOverlap(path, workspace.generation)) throw new Error(`File operation is already in progress: ${path}`);
  await awaitAiToolOperation(awaitPendingFileLoads(workspace, path), signal);
  assertCurrentWorkspace(workspace);
  assertTarget?.();
  if (findNodeByPath(tree.value, path) || getOpenFilesUnderPath(path).length || workspace.session.hasChange(path)) throw new Error(`File already exists: ${path}`);
  await awaitAiToolOperation(trackFileLoad(workspace, path, () => stageImageFile({
    path, blob, session, signal, createOnly: true, activate: false, workspace,
  })), signal);
}

async function aiToolBrowser(name, args, session, signal, imageInputs) {
  const path = name === "browser_screenshot" ? screenshotPath(args.path) : "";
  if (!path) return awaitAiToolOperation(runBrowserTool(name, args, signal, imageInputs, {credentialStore: aiCredentialStore}), signal);
  if (!isWorkspaceLoaded()) throw new Error(tr("ai.error.noWorkspace"));

  // 指定路径时先暂存，成功后才把本次截图附给模型。
  const workspace = captureWorkspace();
  const images = [];
  const result = await awaitAiToolOperation(runBrowserTool(name, args, signal, images), signal);
  assertCurrentWorkspace(workspace);
  const [image] = images;
  assertSpecialReadSize(path, FileUtils.getBase64DecodedSize(image.dataUrl), AI_IMAGE_MAX_FILE_SIZE, "AI browser screenshot");
  const blob = FileUtils.base64ToBlob(image.dataUrl, image.mimeType);
  await stageScreenshot({ path, blob, session, signal, workspace });
  throwIfAiAborted(signal);
  assertCurrentWorkspace(workspace);
  imageInputs.push({ ...image, stagedPath: path });
  return { ...result, image_path: path, dirty: true, mime_type: blob.type, size: blob.size };
}

async function aiToolPreview(name, args, session, signal, imageInputs) {
  const workspace = captureWorkspace();
  let targetSerial = previewTargetSerial;
  let frame = previewFrame.value;
  let rendered = null;
  const assertTarget = () => {
    throwIfAiAborted(signal);
    assertCurrentWorkspace(workspace);
    if (targetSerial !== previewTargetSerial || (frame && frame !== previewFrame.value)) throw new Error("Preview target changed");
    if (rendered) {
      const state = previewSession.getState();
      if (!previewPaneVisible.value || !state.attached || !state.ready || state.error
        || state.path !== rendered.path || state.revision !== rendered.revision
        || (["preview_inspect", "preview_screenshot"].includes(name) && state.viewportRevision !== rendered.viewportRevision)
        || previewSyncSerial) {
        throw new Error("Preview document changed or has pending rendering; result discarded");
      }
    }
    if (name === "preview_screenshot" && previewSession.getState().capture.status !== "active") throw new Error(getAiRequirementStatus("preview_capture").reason);
  };
  assertTarget();
  if (args.timeout_ms !== undefined && (typeof args.timeout_ms !== "number" || !Number.isFinite(args.timeout_ms) || args.timeout_ms <= 0 || args.timeout_ms > 30000)) throw new Error("timeout_ms must be a positive number at most 30000");
  if (args.limit !== undefined) {
    const maximum = name === "preview_inspect" ? 100 : 200;
    if (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > maximum) throw new Error(`limit must be an integer from 1 to ${maximum}`);
  }
  if (name === "preview_evaluate" && (typeof args.code !== "string" || !args.code.trim())) throw new Error("code is required");
  const records = {
    preview_get_errors: ["errors", "ai.summary.previewErrors", previewSession.getErrors],
    preview_get_logs: ["logs", "ai.summary.previewLogs", previewSession.getLogs],
    preview_get_requests: ["requests", "ai.summary.previewRequests", previewSession.getRequests],
  }[name];
  if (records && args.since !== undefined && (typeof args.since !== "number" || !Number.isFinite(args.since) || args.since < 0)) throw new Error("since must be a nonnegative Unix timestamp in milliseconds");

  const destination = name === "preview_screenshot" ? screenshotPath(args.path) : "";
  if (name === "preview_open") {
    const target = splitPreviewPath(typeof args.path === "string" ? args.path : "");
    const path = relativeWorkspacePath(target.path);
    const file = await awaitAiToolOperation(ensureFileState(path, { closed: true, workspace }), signal);
    assertTarget();
    if (file.deleted || !getPreviewType(file)) throw new Error(`File is not previewable: ${path}`);
    openPreview(file, target.suffix);
    targetSerial = previewTargetSerial;
  }
  await awaitAiToolOperation(nextTick(), signal);
  assertTarget();
  frame = previewFrame.value;
  if (!getAiRequirementStatus("preview").met) throw new Error("No attached internal preview iframe");
  if (name === "preview_refresh") {
    targetSerial = ++previewTargetSerial;
    void updatePreviewContent({ force: true });
  }
  // 只等待最新文档准备和桥接连接，不等待资源加载，也不隐式刷新页面。
  while (true) {
    const pending = previewRenderPromise;
    try {
      await awaitAiToolOperation(pending, signal);
    } catch (error) {
      assertTarget();
      if (pending === previewRenderPromise) {
        const current = previewSession.getState();
        // 旧的等待可能已超时，但同一文档的迟到桥接连接仍然可用。
        if (error.code !== "PREVIEW_BRIDGE_TIMEOUT" || !current.ready || current.error || current.path !== previewPath.value || current.suffix !== previewUrlSuffix.value) throw error;
      }
    }
    await awaitAiToolOperation(nextTick(), signal);
    assertTarget();
    if (pending === previewRenderPromise) break;
  }
  if (name === "preview_set_viewport") {
    await awaitAiToolOperation(previewSession.setViewport(args.reset === true ? null : { width: args.width, height: args.height }), signal);
    assertTarget();
    const state = getAiPreviewState();
    return { summary: tr("ai.summary.previewViewport", { details: formatAiPreviewSummary(state) }), ...state };
  }
  const state = previewSession.getState();
  if (!state.ready || state.error || state.path !== previewPath.value || state.suffix !== previewUrlSuffix.value || previewSyncSerial) throw new Error(state.error || "Preview frame is not ready or has pending rendering");
  rendered = { path: state.path, revision: state.revision, viewportRevision: state.viewportRevision };
  assertTarget();
  if (["preview_get_state", "preview_open", "preview_refresh"].includes(name)) return { summary: tr("ai.summary.previewConnected", { details: formatAiPreviewSummary(state) }), ...getAiPreviewState() };
  if (records) {
    const [field, message, read] = records;
    const entries = read({ limit: args.limit, since: args.since });
    assertTarget();
    return { summary: tr(message, { count: entries.length, details: formatAiPreviewSummary(state) }), path: state.path, revision: state.revision, [field]: entries };
  }
  if (name === "preview_inspect" || name === "preview_evaluate") {
    const result = await awaitAiToolOperation(name === "preview_inspect"
      ? previewSession.inspect({ selector: args.selector, limit: args.limit, includeStyles: args.include_styles, timeoutMs: args.timeout_ms })
      : previewSession.evaluate({ code: args.code, args: args.args, timeoutMs: args.timeout_ms }), signal);
    assertTarget();
    return { summary: tr(name === "preview_inspect" ? "ai.summary.previewInspected" : "ai.summary.previewEvaluated", { details: formatAiPreviewSummary(state) }), ...result };
  }

  const captureStatus = getAiRequirementStatus("preview_capture");
  if (!captureStatus.met) throw new Error(captureStatus.reason);
  const image = await awaitAiToolOperation(previewSession.screenshot({ timeoutMs: args.timeout_ms }), signal);
  assertTarget();
  if (image.path !== state.path || image.revision !== state.revision) throw new Error("Preview screenshot target changed");
  assertSpecialReadSize(image.path, image.blob.size, AI_IMAGE_MAX_FILE_SIZE, "AI preview screenshot");
  const dataUrl = await awaitAiToolOperation(FileUtils.readFileAsDataUrl(image.blob), signal);
  assertTarget();
  if (destination) {
    await stageScreenshot({ path: destination, blob: image.blob, session, signal, workspace, assertTarget });
    // 暂存图片本身可能触发预览刷新，已校验的截图仍然有效。
    rendered = null;
  }
  assertTarget();
  imageInputs.push({ source: "preview_screenshot", path: image.path, revision: image.revision, stagedPath: destination, mimeType: "image/png", size: image.blob.size, dataUrl });
  return {
    summary: tr(destination ? "ai.summary.previewScreenshotStaged" : "ai.summary.previewScreenshot", { path: destination, details: formatAiPreviewSummary(image) }),
    path: image.path, revision: image.revision, width: image.width, height: image.height, capturedAt: image.capturedAt,
    viewport: image.viewport, display: image.display, viewportRevision: image.viewportRevision,
    mime_type: "image/png", size: image.blob.size, image_path: destination || null, dirty: Boolean(destination),
  };
}

const formatterDisposables = [];

function registerFormatters() {
  formatterDisposables.splice(0).forEach((disposable) => disposable.dispose());
  const languages = ["javascript", "typescript", "html", "css", "scss", "less", "json", "markdown", "graphql", "yaml"];

  languages.forEach((language) => {
    formatterDisposables.push(monaco.languages.registerDocumentFormattingEditProvider(language, {
      async provideDocumentFormattingEdits(model) {
        const file = getFileByModel(model);
        const formatted = await formatCode(model.getValue(), file?.language || language);
        return formatted == null ? [] : [{ range: model.getFullModelRange(), text: formatted }];
      },
    }));
  });
}

function getFileByModel(model) {
  return Array.from(openFiles.values()).find((file) => file.model === model);
}

async function formatCode(source, language) {
  const prettierConfig = getPrettierConfig(language);
  if (!prettierConfig) return null;

  const { prettier, plugins } = await loadPrettierBundle(prettierConfig.plugins);
  return prettier.format(source, {
    parser: prettierConfig.parser,
    plugins,
    printWidth: 100,
    tabWidth: 2,
    useTabs: false,
    semi: true,
    singleQuote: false,
  });
}

function getPrettierConfig(language) {
  const configs = {
    javascript: { parser: "babel", plugins: ["babel", "estree"] },
    flow: { parser: "flow", plugins: ["flow", "estree"] },
    typescript: { parser: "typescript", plugins: ["typescript", "estree"] },
    html: { parser: "html", plugins: ["html"] },
    vue: { parser: "vue", plugins: ["html"] },
    angular: { parser: "angular", plugins: ["angular", "html"] },
    handlebars: { parser: "glimmer", plugins: ["glimmer"] },
    css: { parser: "css", plugins: ["postcss"] },
    scss: { parser: "scss", plugins: ["postcss"] },
    less: { parser: "less", plugins: ["postcss"] },
    json: { parser: "json", plugins: ["babel", "estree"] },
    jsonc: { parser: "jsonc", plugins: ["babel", "estree"] },
    json5: { parser: "json5", plugins: ["babel", "estree"] },
    markdown: { parser: "markdown", plugins: ["markdown"] },
    mdx: { parser: "mdx", plugins: ["markdown"] },
    graphql: { parser: "graphql", plugins: ["graphql"] },
    yaml: { parser: "yaml", plugins: ["yaml"] },
  };
  return configs[language] || null;
}

async function loadPrettierBundle(pluginNames) {
  if (!prettierStandalonePromise) {
    prettierStandalonePromise = import("prettier/standalone").then(resolveModuleDefault).catch((error) => {
      prettierStandalonePromise = null;
      throw error;
    });
  }
  const [prettier, plugins] = await Promise.all([
    prettierStandalonePromise,
    Promise.all(pluginNames.map(loadPrettierPlugin)),
  ]);
  return { prettier, plugins };
}

function loadPrettierPlugin(name) {
  if (!prettierPluginPromises.has(name)) {
    const loader = prettierPluginLoaders[name];
    if (!loader) return Promise.reject(new Error(`Unsupported Prettier plugin: ${name}`));
    prettierPluginPromises.set(name, loader().then(resolveModuleDefault).catch((error) => {
      prettierPluginPromises.delete(name);
      throw error;
    }));
  }
  return prettierPluginPromises.get(name);
}

const prettierPluginLoaders = Object.freeze({
  angular: () => import("prettier/plugins/angular"),
  babel: () => import("prettier/plugins/babel"),
  estree: () => import("prettier/plugins/estree"),
  flow: () => import("prettier/plugins/flow"),
  glimmer: () => import("prettier/plugins/glimmer"),
  graphql: () => import("prettier/plugins/graphql"),
  html: () => import("prettier/plugins/html"),
  markdown: () => import("prettier/plugins/markdown"),
  postcss: () => import("prettier/plugins/postcss"),
  typescript: () => import("prettier/plugins/typescript"),
  yaml: () => import("prettier/plugins/yaml"),
});

function resolveModuleDefault(module) {
  return module?.default ?? module;
}

function toggleSidePanel() {
  sidePanelVisible.value = !sidePanelVisible.value;
  nextTick(() => editor.value?.layout());
}

function startSidebarResize(event) {
  if (!sidePanelVisible.value) return;
  event.preventDefault();
  sidebarResizing.value = true;
  event.currentTarget.setPointerCapture?.(event.pointerId);
  const move = (moveEvent) => {
    const activityWidth = document.querySelector(".activity-bar")?.getBoundingClientRect().width || 48;
    sidebarWidth.value = clampSidebarWidth(moveEvent.clientX - activityWidth);
    editor.value?.layout();
    diffEditor.value?.layout();
  };
  const stop = () => {
    sidebarResizing.value = false;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
    nextTick(() => editor.value?.layout());
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
  move(event);
}

function clampSidebarWidth(value) {
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.round(Number(value) || DEFAULT_SIDEBAR_WIDTH)));
}

function startPreviewResize(event) {
  if (!previewPaneVisible.value) return;
  event.preventDefault();
  previewResizing.value = true;
  event.currentTarget.setPointerCapture?.(event.pointerId);
  const stage = event.currentTarget.closest(".editor-stage");
  const move = (moveEvent) => {
    const stageRight = stage?.getBoundingClientRect().right || window.innerWidth;
    previewWidth.value = clampPreviewWidth(stageRight - moveEvent.clientX);
    layoutVisibleEditors();
  };
  const stop = () => {
    previewResizing.value = false;
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", stop);
    window.removeEventListener("pointercancel", stop);
    nextTick(layoutVisibleEditors);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", stop);
  window.addEventListener("pointercancel", stop);
  move(event);
}

function clampPreviewWidth(value) {
  return Math.max(PREVIEW_MIN_WIDTH, Math.min(PREVIEW_MAX_WIDTH, Math.round(Number(value) || DEFAULT_PREVIEW_WIDTH)));
}

function triggerFindReferences() {
  if (!activeFile.value) return;
  const targetEditor = activeDiffPath.value ? diffEditor.value?.getModifiedEditor?.() : editor.value;
  targetEditor?.focus?.();
  targetEditor?.trigger("browser-editor", "editor.action.goToReferences", null);
}

function setStatus(left, right) {
  status.left = left;
  status.right = right || "";
}

function reportError(messageKey, error) {
  console.error(tr(messageKey), error);
  const message = formatFileOperationError(error);
  setStatus(tr(messageKey), message);
  showAlert(`${tr(messageKey)}: ${message}`, { tone: "danger" });
}

function reportFileOperationError(error) {
  console.error("File operation failed", error);
  const message = formatFileOperationError(error);
  setStatus(message, "");
  void showAlert(message, { tone: "danger" });
}

function formatFileOperationError(error) {
  if (error instanceof FileTooLargeError || error?.code === "FILE_TOO_LARGE") {
    return tr("error.fileTooLarge", {
      path: error.path || "",
      size: FileUtils.formatFileSize(error.size),
      limit: FileUtils.formatFileSize(error.maxSize),
    });
  }
  return error?.message || String(error);
}

function beforeUnload(event) {
  if (!shouldConfirmLeaveEditor()) return;
  const message = tr(localActiveTasks.value.length ? "local.leave" : "confirm.leaveWithSsh");
  event.preventDefault();
  event.returnValue = message;
  return message;
}

function handlePageHide(event) {
  if (!event.persisted) {
    disconnectExtension();
    previewSession.reset();
  }
  localExecutor.dispose();
  flushAiSessionChanges();
  cancelRunningSftpTasks();
  closeAllSshSessions({ disposeTerminal: true });
}

function hasUnsavedFiles() {
  return Array.from(openFiles.values()).some((file) => file.dirty);
}

function shouldConfirmLeaveEditor() {
  return ["pull", "switchBranch"].includes(gitPanel.value?.writing?.kind) || hasUnsavedFiles() || hasActiveSshSessions() || hasRunningSftpTasks() || localActiveTasks.value.length > 0;
}

function hasRunningSftpTasks() {
  return sftpTasks.some((task) => task.status === "running");
}

function cancelRunningSftpTasks() {
  sftpTasks.filter((task) => task.status === "running").forEach((task) => cancelSftpTask(task.id));
}

function hasActiveSshSessions() {
  return Array.from(sshSessions.values()).some(isSshSessionActive);
}

function isSshSessionActive(session) {
  return Boolean(session && !session.closing && (session.connected || session.ws?.readyState === WebSocket.CONNECTING || session.ws?.readyState === WebSocket.OPEN));
}

async function exportSettingsUrl() {
  const url = new URL(CODE_EDITOR_WEB_PATH, window.location.origin);
  url.searchParams.delete(SETTINGS_URL_PARAM);
  url.hash = `${SETTINGS_URL_PARAM}=${await encodeSettingsForUrl(settings)}`;
  const value = url.toString();
  try {
    await navigator.clipboard.writeText(value);
    setStatus(tr("settings.exportUrlCopied"), SETTINGS_URL_PARAM);
  } catch {
    await showPrompt(tr("settings.exportUrl"), value, { title: tr("settings.exportUrl"), confirmLabel: tr("dialog.close"), selectOnFocus: true });
  }
}

function loadSettings() {
  try {
    return normalizeSettings(JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}"));
  } catch {
    return structuredClone(defaultSettings);
  }
}

async function promptImportSettingsFromUrl() {
  if (!new URLSearchParams(window.location.hash.slice(1)).has(SETTINGS_URL_PARAM)) return;
  const url = window.location.href;
  removeSettingsFromUrl();
  await confirmImportSettings(url);
}

async function importSettingsFromPaste() {
  const input = await showPrompt(tr("settings.pasteUrl"), "", { title: tr("settings.importUrl") });
  if (input != null) await confirmImportSettings(input.trim());
}

async function confirmImportSettings(url) {
  let imported;
  try {
    const encoded = new URLSearchParams(new URL(url).hash.slice(1)).get(SETTINGS_URL_PARAM);
    if (!encoded) throw new Error("Missing settings");
    const snapshot = JSON.parse(await decodeSettingsFromUrl(encoded));
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot)) throw new Error("Invalid settings");
    imported = normalizeSettings(snapshot);
  } catch {
    await showAlert(tr("settings.importInvalid"), { title: tr("settings.importTitle"), tone: "danger" });
    return;
  }
  const confirmed = await showConfirm(tr("settings.importConfirm"), {
    title: tr("settings.importTitle"),
    confirmLabel: tr("settings.importApply"),
    cancelLabel: tr("settings.importKeep"),
  });
  if (confirmed) {
    const importedLocale = imported.locale;
    applySettingsSnapshot(imported);
    if (importedLocale) setLocale(importedLocale);
    settings.locale = getCurrentLocale();
    persistSettings();
    setStatus(tr("settings.importApplied"), SETTINGS_URL_PARAM);
  } else {
    setStatus(tr("settings.importSkipped"), SETTINGS_URL_PARAM);
  }
}

function normalizeSettings(value = {}) {
  const savedSettings = { ...(value || {}) };
  delete savedSettings.sidebarWidth;
  delete savedSettings.previewWidth;
  const shortcuts = { ...vscodeShortcuts, ...(savedSettings.shortcuts || {}) };
  const git = {
    name: typeof savedSettings.git?.name === "string" ? savedSettings.git.name : "",
    email: typeof savedSettings.git?.email === "string" ? savedSettings.git.email : "",
    credentials: Array.isArray(savedSettings.git?.credentials) ? savedSettings.git.credentials.filter(Boolean).map(item => ({
      host: String(item.host || "").trim(), username: String(item.username || "").trim(), token: String(item.token || "").trim(),
    })) : [],
  };
  if (shortcuts.aiComplete === LEGACY_AI_COMPLETE_SHORTCUT) shortcuts.aiComplete = vscodeShortcuts.aiComplete;
  if (shortcuts.foldAll === LEGACY_FOLD_ALL_SHORTCUT) shortcuts.foldAll = vscodeShortcuts.foldAll;
  if (shortcuts.unfoldAll === LEGACY_UNFOLD_ALL_SHORTCUT) shortcuts.unfoldAll = vscodeShortcuts.unfoldAll;
  const ai = { ...defaultAiSettings, ...(savedSettings.ai || {}) };
  const backend = { ...defaultBackendSettings, ...(savedSettings.backend || {}) };
  const ssh = { ...defaultSshSettings, ...(savedSettings.ssh || {}) };
  savedSettings.maxMemoryReadBytes = normalizeMemoryLimit(savedSettings.maxMemoryReadBytes, DEFAULT_MAX_MEMORY_READ_BYTES);
  savedSettings.maxMemoryWriteBytes = normalizeMemoryLimit(savedSettings.maxMemoryWriteBytes, DEFAULT_MAX_MEMORY_WRITE_BYTES);
  if (!aiReasoningEfforts.includes(ai.reasoningEffort)) ai.reasoningEffort = defaultAiSettings.reasoningEffort;
  ai.autoSaveSessions = Boolean(ai.autoSaveSessions);
  ai.keepScreenAwake = ai.keepScreenAwake === true;
  ai.reviewModel = String(ai.reviewModel || "").trim();
  ai.npmRegistryUrl = String(ai.npmRegistryUrl || "").trim().replace(/\/+$/, "");
  ai.globalPrompt = String(ai.globalPrompt || "").slice(0, AI_GLOBAL_PROMPT_MAX_CHARS);
  backend.enabled = Boolean(backend.enabled);
  backend.baseUrl = normalizeBackendBaseUrlValue(backend.baseUrl) || defaultBackendSettings.baseUrl;
  if (!sshTerminalThemes[ssh.terminalTheme]) ssh.terminalTheme = defaultSshSettings.terminalTheme;
  ssh.whitelistTemplate = String(ssh.whitelistTemplate || DEFAULT_SSH_WHITELIST_TEMPLATE).trim();
  ssh.connections = Array.isArray(ssh.connections) ? ssh.connections.map(normalizeStoredSshConfig).filter(Boolean) : [];
  const localExecutor = normalizeLocalExecutorSettings(savedSettings.localExecutor);
  return { ...defaultSettings, ...savedSettings, shortcuts, git, ai, backend, ssh, localExecutor };
}

function applySettingsSnapshot(value) {
  Object.keys(settings).forEach((key) => { delete settings[key]; });
  Object.assign(settings, value);
  applyLocalExecutorSettings();
  settings.locale = getCurrentLocale();
  document.documentElement.lang = getCurrentLocale();
  if (monaco) applyTheme();
  applyEditorOptions();
  applySshTerminalTheme();
  if (monaco) registerKeybindings();
}

function normalizeStoredSshConfig(value) {
  const config = normalizeSshConfig(value);
  if (!config.id) config.id = createSshConfigId();
  return config.name || config.host ? config : null;
}

function removeSettingsFromUrl() {
  const url = new URL(window.location.href);
  const hashParams = new URLSearchParams(url.hash.replace(/^#/, ""));
  hashParams.delete(SETTINGS_URL_PARAM);
  url.hash = hashParams.toString();
  window.history.replaceState(window.history.state, "", url.toString());
}

async function encodeSettingsForUrl(value) {
  const json = JSON.stringify(JSON.parse(JSON.stringify(value)));
  const bytes = await transformSettingsBytes(new TextEncoder().encode(json), new CompressionStream("deflate-raw"));
  return FileUtils.bytesToBase64Url(bytes);
}

async function decodeSettingsFromUrl(value) {
  const compressed = FileUtils.base64UrlToBytes(value);
  const bytes = await transformSettingsBytes(compressed, new DecompressionStream("deflate-raw"));
  return new TextDecoder().decode(bytes);
}

async function transformSettingsBytes(bytes, transform) {
  const stream = new Blob([bytes]).stream().pipeThrough(transform);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function persistSettings() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

function normalizeMemoryLimit(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 1 ? Math.round(number) : fallback;
}

function bytesToMegabytes(value) {
  return Math.max(1, Number((normalizeMemoryLimit(value, MEBIBYTE) / MEBIBYTE).toFixed(2)));
}

function megabytesToBytes(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 1 ? Math.round(number * MEBIBYTE) : fallback;
}

function createFileOperationPolicy() {
  return new FileOperationPolicy({
    maxMemoryReadBytes: settings.maxMemoryReadBytes,
    maxMemoryWriteBytes: settings.maxMemoryWriteBytes,
    maxListEntries: Number.MAX_SAFE_INTEGER,
    maxWalkEntries: Number.MAX_SAFE_INTEGER,
  });
}

function syncFileOperationPolicy() {
  if (!fileSession.value) return;
  fileSession.value.fileSystem.policy.maxMemoryReadBytes = normalizeMemoryLimit(settings.maxMemoryReadBytes, DEFAULT_MAX_MEMORY_READ_BYTES);
  fileSession.value.fileSystem.policy.maxMemoryWriteBytes = normalizeMemoryLimit(settings.maxMemoryWriteBytes, DEFAULT_MAX_MEMORY_WRITE_BYTES);
}

function shouldHideName(name) {
  return name === ".git" || name === "node_modules" || name === ".DS_Store";
}

function isImageEntry(entry) {
  return FileUtils.isImageFile({ name: entry?.name, type: entry?.mimeType || entry?.type || "" });
}

// 预览资源和脚本输出仍需按元数据决定传输格式，不能把任意字节转为字符串。
function isKnownTextEntry(entry) {
  return entry?.kind === "file" && FileUtils.isTextFile({ name: entry.name, type: entry.mimeType || entry.type || "" })
    && (!Number.isFinite(entry.size) || entry.size <= fileSession.value.fileSystem.policy.maxMemoryReadBytes);
}

function isTextReadError(error) {
  return error?.code === "NOT_TEXT" || error?.code === "UNSUPPORTED_ENCODING";
}

async function readWorkspaceDocument(workspace, node, options) {
  workspace.session.fileSystem.policy.assertMemoryRead(node.path, node.size);
  // 编辑器只按 UTF-8 写回，避免修改文件时无意转换编码。
  return FileUtils.readTextDocument(await workspace.session.readBlob(node.path, options), { utf8Only: true });
}

function assertOpenFileMemoryRead(file) {
  if (isTextFileState(file)) {
    fileSession.value.fileSystem.policy.assertMemoryRead(file.path, fileSession.value.fileSystem.policy.getTextSize(file.model.getValue()));
  } else {
    const blob = getActiveBlobFile(file);
    if (blob) fileSession.value.fileSystem.policy.assertMemoryRead(file.path, blob.size);
  }
}

function assertSpecialReadSize(path, size, businessLimit, operation) {
  const maxSize = Math.min(businessLimit, fileSession.value.fileSystem.policy.maxMemoryReadBytes);
  if (Number.isFinite(size) && size > maxSize) throw new FileTooLargeError(path, { size, maxSize, operation });
}

function normalizeWorkspacePath(path) {
  const value = decodeWorkspacePath(path).trim().replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+/g, "/");
  if (!value || value.split("/").some((part) => part === "..")) throw new Error(tr("error.invalidPath"));
  const normalized = normalizeFilePath(value);
  if (!normalized) throw new Error(tr("error.invalidPath"));
  return normalized;
}

function decodeWorkspacePath(path) {
  const value = String(path || "");
  try {
    return decodeURI(value);
  } catch {
    return value;
  }
}

function findNodeByPath(nodes, path) {
  for (const node of nodes) {
    if (node.path === path) return node;
    const match = findNodeByPath(node.children || [], path);
    if (match) return match;
  }
  return null;
}

function flattenTree(nodes, maxItems = 200) {
  const items = [];
  const visit = (children) => {
    for (const node of children) {
      if (items.length >= maxItems) break;
      items.push(node);
      if (node.children?.length) visit(node.children);
    }
  };
  visit(nodes);
  return items;
}

function isTextFileState(file) {
  return Boolean(file?.model && file.fileType === "text");
}

async function ensureFileState(path, options = {}) {
  const workspace = options.workspace || captureWorkspace();
  assertCurrentWorkspace(workspace);
  // 文件节点的路径来自磁盘，不能按 URL 解码或去掉文件名两端的空格。
  const normalized = options.node?.path ?? normalizeWorkspacePath(path);
  if (isExternalWritePath(normalized, workspace.generation)) throw new Error(`File operation is already in progress: ${normalized}`);
  const existing = openFiles.get(normalized);
  if (existing) {
    if (!isTextFileState(existing)) throw new Error(`File is not readable text: ${normalized}`);
    assertOpenFileMemoryRead(existing);
    existing.fileType = "text";
    return existing;
  }
  return trackFileLoad(workspace, normalized, async () => {
    assertCurrentWorkspace(workspace);
    if (isExternalWritePath(normalized, workspace.generation)) throw new Error(`File operation is already in progress: ${normalized}`);
    const loaded = openFiles.get(normalized);
    if (loaded) {
      if (!isTextFileState(loaded)) throw new Error(`File is not readable text: ${normalized}`);
      assertOpenFileMemoryRead(loaded);
      return loaded;
    }

    const node = options.node || findNodeByPath(tree.value, normalized);
    if (!node || node.kind !== "file") {
      if (options.create) {
        assertFilePathAncestors(normalized);
        return createVirtualFileState(normalized, {...options, workspace});
      }
      throw new Error(`File not found: ${normalized}`);
    }
    if (isImageEntry(node)) throw new Error(`File is not readable text: ${normalized}`);
    const { content, bom } = await readWorkspaceDocument(workspace, node, { adoptBase: true });
    assertCurrentWorkspace(workspace);
    if (isExternalWritePath(normalized, workspace.generation)) throw new Error(`File operation is already in progress: ${normalized}`);
    const concurrent = openFiles.get(normalized);
    if (concurrent) {
      if (!isTextFileState(concurrent)) throw new Error(`File is not readable text: ${normalized}`);
      return concurrent;
    }

    const language = getLanguageId(node.name);
    const monacoLanguage = getMonacoLanguageId(language);
    const model = getOrCreateWorkspaceModel(content, monacoLanguage, node.path, true);
    workspaceModelPaths.delete(node.path);
    const fileState = { name: node.name, path: node.path, fileType: "text", bom: Boolean(bom), model, originalModel: null, savedValue: content, lastLegalValue: content, lastStagedValue: content, dirty: false, closed: options.closed ?? true, language, monacoLanguage, isNew: false, persisted: true, deleted: false, size: node.size, mimeType: node.mimeType || getMimeType(node.path), version: node.version };
    attachTextModelListener(fileState);
    openFiles.set(node.path, fileState);
    touchDirtyState();
    return fileState;
  });
}

async function ensureAnyFileState(path, options = {}) {
  const workspace = options.workspace || captureWorkspace();
  assertCurrentWorkspace(workspace);
  const normalized = options.node?.path ?? normalizeWorkspacePath(path);
  if (isExternalWritePath(normalized, workspace.generation)) throw new Error(`File operation is already in progress: ${normalized}`);
  const existing = openFiles.get(normalized);
  if (existing) {
    const nextClosed = options.closed ?? existing.closed;
    if (existing.closed !== nextClosed) {
      existing.closed = nextClosed;
      openFiles.set(normalized, existing);
      touchDirtyState();
    }
    return existing;
  }
  const node = options.node || findNodeByPath(tree.value, normalized);
  if (!node || node.kind !== "file") {
    if (options.create) return ensureFileState(normalized, {...options, workspace});
    throw new Error(`File not found: ${normalized}`);
  }
  if (isImageEntry(node)) {
    return trackFileLoad(workspace, normalized, async () => {
      const blob = await workspace.session.readBlob(normalized, { adoptBase: true });
      assertCurrentWorkspace(workspace);
      if (isExternalWritePath(normalized, workspace.generation)) throw new Error(`File operation is already in progress: ${normalized}`);
      return openFiles.get(normalized) || createImageFileState(node, blob, options);
    });
  }
  try {
    return await ensureFileState(normalized, {...options, workspace, node});
  } catch (error) {
    if (!isTextReadError(error) && error.code !== FileTooLargeError.code) throw error;
    assertCurrentWorkspace(workspace);
    if (isExternalWritePath(normalized, workspace.generation)) throw error;
    return openFiles.get(normalized) || createUnsupportedFileState(node, options, error);
  }
}

async function createVirtualFileState(path, options = {}) {
  const workspace = options.workspace || captureWorkspace();
  if (!isCurrentWorkspace(workspace)) throw new Error("Workspace session changed");
  if (isExternalWritePath(path, workspace.generation)) throw new Error(`File operation is already in progress: ${path}`);
  assertFilePathAncestors(path);
  const name = path.split("/").pop();
  const content = String(options.content ?? "");
  const language = getLanguageId(name);
  const monacoLanguage = getMonacoLanguageId(language);
  const model = getOrCreateWorkspaceModel(content, monacoLanguage, path, true);
  workspaceModelPaths.delete(path);
  const fileState = { name, path, fileType: "text", model, originalModel: null, savedValue: "", lastLegalValue: content, lastStagedValue: "", dirty: true, closed: options.closed ?? true, language, monacoLanguage, isNew: true, persisted: false, deleted: false, size: workspace.session.fileSystem.policy.getTextSize(content), mimeType: getMimeType(path, "text/plain;charset=utf-8"), version: null };
  attachTextModelListener(fileState);
  openFiles.set(path, fileState);
  notifyPreviewFileChanged(path);
  try {
    await queueFileStage(fileState, (session) => session.stageText(path, content, {
      mimeType: fileState.mimeType,
      createOnly: true,
    }), workspace);
    fileState.lastStagedValue = content;
  } catch (error) {
    if (isCurrentWorkspace(workspace)) removeFileState(path);
    throw error;
  }
  if (isCurrentWorkspace(workspace)) touchDirtyState();
  return fileState;
}

async function aiToolLoadCredentials({ path } = {}) {
  const normalized = normalizeWorkspacePath(path);
  const file = await ensureFileState(normalized, { closed: true });
  if (file.deleted) throw new Error(`File is marked for deletion: ${file.path}`);
  const result = aiCredentialStore.load(file.path, file.model.getValue());
  return { summary: tr("ai.summary.credentialsLoaded", { count: result.loaded_keys.length, path: file.path }), ...result };
}

function aiToolListCredentials() {
  const credentials = aiCredentialStore.list();
  return { summary: tr("ai.summary.credentialsListed", { count: credentials.length }), credentials };
}

async function aiToolListFiles({ path = "", max_items: maxItems = 200, recursive = false } = {}) {
  const rawPath = String(path || "").trim();
  const normalizedPath = !rawPath || rawPath === "." ? "" : normalizeWorkspacePath(rawPath);
  const nodes = normalizedPath ? [findNodeByPath(tree.value, normalizedPath)].filter(Boolean) : tree.value;
  if (normalizedPath && !nodes.length) throw new Error(`Path not found: ${path}`);
  const limit = Math.max(1, Math.min(Number(maxItems) || 200, 1000));
  const sourceNodes = normalizedPath && nodes[0]?.kind === "directory" ? nodes[0].children || [] : nodes;
  const listed = recursive ? flattenTree(nodes, limit) : sourceNodes.slice(0, limit);
  const items = listed.map(({ path, kind }) => ({ path, kind }));
  return { summary: tr("ai.summary.filesListed", { count: items.length, path: normalizedPath || "." }), items };
}

async function aiToolRefreshTree({ collapse_all: collapseAll = false } = {}) {
  if (!rootHandle.value) throw new Error("No workspace loaded");
  await refreshTree({ collapseAll: Boolean(collapseAll) });
  const count = countTreeNodes(diskTree.value);
  return { summary: tr("ai.summary.filesRefreshed", { count }), count };
}

async function aiToolLoadDocuments({sources, encoding = "utf-8"}, session, signal) {
  if (!Array.isArray(sources) || !sources.length) throw new Error("sources must be a nonempty array");
  const workspace = captureWorkspace();
  const proxy = new RequestProxy(isBackendEnabled() ? getBackendBaseUrl() : "");
  const maxBytes = normalizeMemoryLimit(settings.maxMemoryReadBytes, DEFAULT_MAX_MEMORY_READ_BYTES);
  const documents = [];
  const errors = [];
  const seen = new Set();
  for (const input of sources) {
    throwIfAiAborted(signal);
    try {
      if (typeof input !== "string" || !input.trim()) throw new Error("Expected a file path or HTTP(S) URL");
      const location = input.trim();
      const remote = /^https?:\/\//i.test(location);
      const source = remote ? new URL(location).href : normalizeWorkspacePath(location);
      if (seen.has(source)) continue;
      seen.add(source);
      let blob;
      if (remote) {
        const network = new NetworkLimit(proxy, {maxResponseBytes: maxBytes, maxResponseTotalBytes: maxBytes});
        const response = await network.fetch(source, {signal, credentials: "omit"});
        if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
        blob = await response.blob();
      } else {
        if (!workspace.session) throw new Error("No workspace loaded");
        blob = await readWorkspaceInputBlob(source, "effective", workspace);
      }
      const { content } = await FileUtils.readTextDocument(blob, {fallbackEncoding: encoding});
      documents.push({source, content});
    } catch (error) {
      throwIfAiAborted(signal);
      if (error.name === "AbortError") throw error;
      errors.push({source: input, error: error.message || String(error)});
    }
  }
  throwIfAiAborted(signal);
  assertCurrentWorkspace(workspace);
  const snapshots = new Map(session.loadedDocuments.map((doc) => [doc.source, doc]));
  for (const doc of documents) snapshots.set(doc.source, doc);
  session.loadedDocuments = Array.from(snapshots.values());
  if (documents.length) markAiSessionChanged(session);
  return {ok: documents.length > 0, summary: tr("ai.summary.loadedDocuments", {count: documents.length, failed: errors.length}), documents, errors};
}

async function readAiFilePage(path, options, workspace = captureWorkspace()) {
  const file = await ensureFileState(path, { closed: true, workspace });
  assertCurrentWorkspace(workspace);
  return { path: file.path, language: file.language, dirty: file.dirty, deleted: Boolean(file.deleted), ...getLineBasedContentSlice(file.model, options) };
}

async function aiToolReadFile({ path, offset, limit, cursor, max_chars: maxChars } = {}) {
  const result = await readAiFilePage(path, { offset, limit, cursor, maxChars });
  return { summary: tr("ai.summary.readFile", { details: formatAiReadFileSummary(result) }), ...result };
}

function formatAiFileSummaryFlags(file) {
  const flags = [file.truncated && tr("ai.summary.partial"), file.dirty && tr("status.unsaved"), file.deleted && tr("ai.summary.pendingDelete")].filter(Boolean);
  return flags.length ? `; ${flags.join("; ")}` : "";
}

function formatAiReadFileSummary(file) {
  return tr("ai.summary.readDetails", { path: file.path, line: file.start_line ?? 1, returned: file.returned_chars, total: file.content_chars, flags: formatAiFileSummaryFlags(file) });
}

async function aiToolReadImage(path) {
  const normalized = normalizeWorkspacePath(path);
  const opened = openFiles.get(normalized);
  let file;
  if (opened) {
    if (opened.fileType !== "image" || opened.deleted) throw new Error(`File is not an image: ${normalized}`);
    file = getActiveImageBlob(opened);
    if (!file) throw new Error(`Image data is unavailable: ${normalized}`);
  } else {
    const node = findNodeByPath(tree.value, normalized);
    if (!node || node.kind !== "file") throw new Error(`File not found: ${normalized}`);
    file = await fileSession.value.readBlob(normalized);
  }
  if (!FileUtils.isImageFile(new File([file], normalized.split("/").pop(), { type: file.type }))) throw new Error(`File is not an image: ${normalized}`);
  assertSpecialReadSize(normalized, file.size, AI_IMAGE_MAX_FILE_SIZE, "AI image read");
  const mimeType = FileUtils.getImageMimeType(normalized, file.type);
  const dataUrl = FileUtils.normalizeImageDataUrl(await FileUtils.readFileAsDataUrl(file), mimeType);
  return { path: normalized, mimeType, size: file.size, dataUrl };
}

async function aiToolGenerateOrEditImage({ prompt, output_path: outputPath, input_path: inputPath, mask_path: maskPath, size = "auto", quality = "auto", background = "auto", output_format: outputFormat, frame_count: frameCount, frame_duration_ms: frameDurationMs, overwrite = false } = {}, session = getActiveAiSession(), signal) {
  const workspace = captureWorkspace();
  assertCurrentWorkspace(workspace);
  throwIfAiAborted(signal);
  const normalizedPrompt = String(prompt || "").trim();
  if (!normalizedPrompt) throw new Error("prompt is required");
  const normalizedOutputPath = normalizeWorkspacePath(outputPath);
  const format = normalizeImageOutputFormat(outputFormat, normalizedOutputPath);
  if (format !== "gif" && (frameCount !== undefined || frameDurationMs !== undefined)) throw new Error("frame_count and frame_duration_ms require GIF output");
  if (frameCount !== undefined && (!Number.isInteger(frameCount) || frameCount < 2 || frameCount > 16)) throw new Error("frame_count must be an integer between 2 and 16");
  if (frameDurationMs !== undefined && (!Number.isInteger(frameDurationMs) || frameDurationMs < 20 || frameDurationMs > 2000)) throw new Error("frame_duration_ms must be an integer between 20 and 2000");
  const normalizedInputPath = inputPath ? normalizeWorkspacePath(inputPath) : "";
  assertFilePathAncestors(normalizedOutputPath);
  if (isExternalWritePath(normalizedOutputPath, workspace.generation)) throw new Error(`File operation is already in progress: ${normalizedOutputPath}`);
  if (maskPath && !normalizedInputPath) throw new Error("mask_path requires input_path");
  const existingTarget = openFiles.get(normalizedOutputPath) || findNodeByPath(tree.value, normalizedOutputPath);
  if (existingTarget?.kind === "directory") throw new Error(`Output path is a directory: ${normalizedOutputPath}`);
  if (existingTarget && normalizedOutputPath !== normalizedInputPath && !overwrite) throw new Error(`File already exists: ${normalizedOutputPath}`);
  if (openFiles.get(normalizedOutputPath) && openFiles.get(normalizedOutputPath).fileType !== "image") throw new Error(`Output file is not an image: ${normalizedOutputPath}`);

  const input = normalizedInputPath ? await getWorkspaceImageSource(normalizedInputPath, { workspace }) : null;
  const mask = maskPath ? await getWorkspaceImageSource(maskPath, { mask: true, workspace }) : null;
  assertCurrentWorkspace(workspace);
  throwIfAiAborted(signal);
  if (input && mask && input.width && mask.width && (input.width !== mask.width || input.height !== mask.height)) throw new Error("mask_path dimensions must match input_path");
  validateAiConfig(settings.ai.imageModel.trim());
  const image = await aiClient.generateImage({
    model: settings.ai.imageModel.trim(),
    signal,
    prompt: normalizedPrompt,
    inputBlob: input?.blob,
    inputName: input?.name,
    inputWidth: input?.width,
    inputHeight: input?.height,
    maskBlob: mask?.blob,
    maskName: mask?.name,
    size: String(size || "auto"),
    quality: String(quality || "auto"),
    background: String(background || "auto"),
    outputFormat: format,
    frameCount,
    frameDurationMs,
    outputPath: normalizedOutputPath,
    maxOutputBytes: getImageOutputLimit(),
  });
  return stageGeneratedImage({
    path: normalizedOutputPath,
    blob: image.blob,
    inputPath: input?.path,
    session,
    signal,
    createOnly: !existingTarget && !overwrite,
    workspace,
  });
}

async function stageGeneratedImage({ path, blob, inputPath = null, session, signal, createOnly, workspace }) {
  throwIfAiAborted(signal);
  assertCurrentWorkspace(workspace);
  assertImageOutputSize(path, blob.size);
  const dimensions = await readImageDimensions(blob);
  throwIfAiAborted(signal);
  assertCurrentWorkspace(workspace);
  const operation = inputPath ? "edited" : "generated";
  const file = await trackFileLoad(workspace, path, () => stageImageFile({
    path,
    blob,
    session,
    signal,
    createOnly,
    workspace,
  }));
  assertCurrentWorkspace(workspace);
  const summary = tr(inputPath ? "ai.imageEdited" : "ai.imageGenerated", { path: file.path }) + (file.dirty ? ` (${tr("status.unsaved")})` : "");
  setStatus(summary, tr("status.unsaved"));
  return {
    summary,
    image_path: file.path,
    input_path: inputPath,
    operation,
    mime_type: file.mimeType,
    size: file.size,
    width: dimensions.width,
    height: dimensions.height,
    dirty: file.dirty,
    created: file.isNew,
  };
}

function normalizeImageOutputFormat(value, path) {
  const requested = String(value || "").trim().toLowerCase().replace("jpg", "jpeg");
  const extension = FileUtils.getFileExtension(path).replace("jpg", "jpeg");
  const format = requested || extension;
  if (!["png", "jpeg", "webp", "gif"].includes(format)) throw new Error("output_path must end in .png, .jpg, .jpeg, .webp, or .gif");
  if (requested && extension !== requested) throw new Error(`output_format ${requested} does not match output_path: ${path}`);
  return format;
}

async function getWorkspaceImageSource(path, options = {}) {
  const workspace = options.workspace || captureWorkspace();
  assertCurrentWorkspace(workspace);
  const normalized = normalizeWorkspacePath(path);
  if (isExternalWritePath(normalized, workspace.generation)) throw new Error(`File operation is already in progress: ${normalized}`);
  const opened = openFiles.get(normalized);
  let blob;
  let name = normalized.split("/").pop();
  if (opened) {
    if (opened.fileType !== "image" || opened.deleted) throw new Error(`File is not an image: ${normalized}`);
    blob = getActiveImageBlob(opened);
  } else {
    const node = findNodeByPath(tree.value, normalized);
    if (!node || node.kind !== "file") throw new Error(`File not found: ${normalized}`);
    blob = await workspace.session.readBlob(normalized);
    assertCurrentWorkspace(workspace);
    name = node.name;
  }
  if (!blob || !FileUtils.isImageFile(new File([blob], name, { type: blob.type }))) throw new Error(`File is not an image: ${normalized}`);
  const mimeType = FileUtils.getImageMimeType(name, blob.type);
  if (options.mask) {
    if (mimeType !== "image/png") throw new Error(`Mask must be a PNG image: ${normalized}`);
    assertSpecialReadSize(normalized, blob.size, AI_IMAGE_MASK_MAX_FILE_SIZE, "AI image mask read");
  } else {
    if (!["image/png", "image/jpeg", "image/webp"].includes(mimeType)) throw new Error(`Image edit input must be PNG, JPEG, or WebP: ${normalized}`);
    assertSpecialReadSize(normalized, blob.size, AI_IMAGE_MAX_FILE_SIZE, "AI image input read");
  }
  const dimensions = await readImageDimensions(blob);
  assertCurrentWorkspace(workspace);
  return { path: normalized, name, blob, mimeType, ...dimensions };
}

async function readImageDimensions(blob) {
  if (!window.createImageBitmap) return { width: 0, height: 0 };
  try {
    const bitmap = await createImageBitmap(blob);
    const dimensions = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return dimensions;
  } catch {
    return { width: 0, height: 0 };
  }
}

async function stageImageFile({ path, blob, session, signal, createOnly = false, activate = true, workspace = captureWorkspace() }) {
  assertCurrentWorkspace(workspace);
  assertFilePathAncestors(path);
  if (isExternalWritePath(path, workspace.generation)) throw new Error(`File operation is already in progress: ${path}`);
  throwIfAiAborted(signal);
  let file = openFiles.get(path);
  let createdState = false;
  if (!file) {
    const node = findNodeByPath(tree.value, path);
    if (node) {
      const diskFile = await trackFileLoad(workspace, path, () => workspace.session.readBlob(path, { view: "base" }));
      throwIfAiAborted(signal);
      assertCurrentWorkspace(workspace);
      if (isExternalWritePath(path, workspace.generation)) throw new Error(`File operation is already in progress: ${path}`);
      if (!FileUtils.isImageFile(diskFile)) throw new Error(`Output file is not an image: ${path}`);
      file = createImageFileState(node, diskFile, { closed: false });
    } else {
      file = createVirtualImageFileState(path, blob, workspace);
      createdState = true;
    }
  }
  throwIfAiAborted(signal);
  if (file.fileType !== "image") throw new Error(`Output file is not an image: ${path}`);
  try {
    if (file.blob !== blob || !workspace.session.hasChange(path)) {
      await stageImageFileBlob(file, blob, { createOnly, workspace });
    }
  } catch (error) {
    if (createdState) removeFileState(path);
    throw error;
  }
  file.deleted = false;
  if (activate) file.closed = false;
  else if (createdState) file.closed = true;
  if (file.isNew) file.aiCreated = true;
  markAiTouchedFile(file, session);
  updateDirtyState(file);
  if (activate) activateFile(file.path);
  return file;
}

async function stageBinaryFile({ path, blob, session, signal, workspace = captureWorkspace() }) {
  assertCurrentWorkspace(workspace);
  assertFilePathAncestors(path);
  if (isExternalWritePath(path, workspace.generation)) throw new Error(`File operation is already in progress: ${path}`);
  throwIfAiAborted(signal);
  let file = openFiles.get(path);
  let createdState = false;
  if (!file) {
    const node = findNodeByPath(tree.value, path);
    if (node) {
      if (node.kind !== "file" || isKnownTextEntry(node) || isImageEntry(node)) throw new Error(`Output file type does not match binary content: ${path}`);
      const diskFile = await trackFileLoad(workspace, path, () => workspace.session.readBlob(path, { view: "base" }));
      throwIfAiAborted(signal);
      assertCurrentWorkspace(workspace);
      file = createBinaryFileState(node, diskFile, { closed: true });
    } else {
      file = createVirtualBinaryFileState(path, blob, workspace);
      createdState = true;
    }
  } else if (file.fileType === "unsupported" && !getActiveBlobFile(file)) {
    const diskFile = await trackFileLoad(workspace, path, () => workspace.session.readBlob(path, { view: "base" }));
    throwIfAiAborted(signal);
    assertCurrentWorkspace(workspace);
    file.blob = markRaw(diskFile);
    file.savedBlob = markRaw(diskFile);
  }
  if (file.fileType !== "unsupported" || !getActiveBlobFile(file)) throw new Error(`Output file type does not match binary content: ${path}`);
  try {
    await stageBinaryFileBlob(file, blob, { createOnly: createdState, workspace });
  } catch (error) {
    if (createdState) removeFileState(path);
    throw error;
  }
  file.deleted = false;
  if (file.isNew) file.aiCreated = true;
  markAiTouchedFile(file, session);
  updateDirtyState(file);
  return file;
}

function createVirtualImageFileState(path, blob, workspace = captureWorkspace()) {
  assertCurrentWorkspace(workspace);
  assertFilePathAncestors(path);
  if (isExternalWritePath(path, workspace.generation)) throw new Error(`File operation is already in progress: ${path}`);
  const name = path.split("/").pop();
  const imageBlob = markRaw(blob);
  const fileState = { name, path, fileType: "image", blob: imageBlob, savedBlob: null, objectUrl: URL.createObjectURL(imageBlob), size: imageBlob.size, mimeType: imageBlob.type || FileUtils.getImageMimeType(name), dirty: true, closed: false, language: "plaintext", monacoLanguage: "plaintext", isNew: true, persisted: false, deleted: false, version: null };
  fileState.model = getOrCreatePreviewModel(getReadonlyPreviewContent(fileState), path);
  openFiles.set(path, fileState);
  notifyPreviewFileChanged(path);
  touchDirtyState();
  return fileState;
}

function createVirtualBinaryFileState(path, blob, workspace = captureWorkspace()) {
  assertCurrentWorkspace(workspace);
  assertFilePathAncestors(path);
  if (isExternalWritePath(path, workspace.generation)) throw new Error(`File operation is already in progress: ${path}`);
  const name = path.split("/").pop();
  const binaryBlob = markRaw(blob);
  const fileState = { name, path, fileType: "unsupported", blob: binaryBlob, savedBlob: null, size: binaryBlob.size, mimeType: binaryBlob.type || getMimeType(name), dirty: true, closed: true, language: "plaintext", monacoLanguage: "plaintext", isNew: true, persisted: false, deleted: false, version: null };
  fileState.model = getOrCreatePreviewModel(getReadonlyPreviewContent(fileState), path);
  openFiles.set(path, fileState);
  notifyPreviewFileChanged(path);
  touchDirtyState();
  return fileState;
}

async function aiToolReadFiles({ paths, offset, limit, cursors = {}, max_chars_per_file: maxChars } = {}) {
  if (!Array.isArray(paths)) throw new Error("paths must be an array");
  if (!paths.length || paths.length > AI_TOOL_MAX_READ_FILES) {
    return { ok: false, summary: tr("ai.summary.batchSizeRejected", { count: paths.length, limit: AI_TOOL_MAX_READ_FILES }), requested: paths.length, limit: AI_TOOL_MAX_READ_FILES, files: [] };
  }
  if (!cursors || typeof cursors !== "object" || Array.isArray(cursors) || Object.entries(cursors).some(([path, cursor]) => !paths.includes(path) || typeof cursor !== "string")) throw new Error("cursors must map requested paths to their next_cursor");
  if (Object.keys(cursors).length && (offset != null || limit != null)) throw new Error("Omit offset and limit when using cursors");
  const workspace = captureWorkspace();
  const files = [];
  for (const path of paths) {
    const cursor = Object.hasOwn(cursors, path) ? cursors[path] : undefined;
    files.push(await readAiFilePage(path, { offset, limit, cursor, maxChars }, workspace));
  }
  return { summary: tr("ai.summary.readFiles", { count: files.length, details: files.map(formatAiReadFileSummary).join("; ") }), files };
}

function getLineBasedContentSlice(model, { offset, limit, cursor, maxChars }) {
  const totalLines = model.getLineCount();
  let first = Math.min(totalLines + 1, Math.max(1, Math.floor(Number(offset) || 1)));
  let last = limit == null ? totalLines : Math.min(totalLines, first - 1 + Math.max(1, Math.floor(Number(limit) || 1)));
  let normalizeEol = offset != null || limit != null;
  let resumeAt;
  const revision = [performance.timeOrigin, workspaceGeneration, model.id, model.getVersionId()].join("/");
  if (cursor != null) {
    if (normalizeEol) throw new Error("Omit offset and limit when using cursor");
    let saved;
    try { saved = JSON.parse(atob(cursor)); } catch { throw new Error("Invalid read cursor"); }
    if (!Array.isArray(saved) || saved.length !== 5 || saved[0] !== revision) throw new Error("Invalid or stale cursor. Read the file again.");
    [, first, last, normalizeEol, resumeAt] = saved;
    if (![first, last, resumeAt].every(Number.isSafeInteger) || first < 1 || last < first || last > totalLines || typeof normalizeEol !== "boolean") throw new Error("Invalid read cursor");
  }
  const from = first > totalLines ? model.getValueLength() : model.getOffsetAt({ lineNumber: first, column: 1 });
  const to = model.getOffsetAt({ lineNumber: last, column: model.getLineMaxColumn(last) });
  const start = resumeAt ?? from;
  if (resumeAt != null && (start < from || start >= to)) throw new Error("Invalid read cursor position");

  // 旧的按行读取返回 LF，整文件读取保留模型换行。游标始终使用模型的原始偏移。
  const extraEolUnit = normalizeEol ? model.getEOL().length - 1 : 0;
  const cap = Math.floor(clampToolCharLimit(maxChars));
  const startPos = model.getPositionAt(start);
  const probeEnd = model.getPositionAt(Math.min(to, start + cap * (1 + extraEolUnit) + 2));
  const available = model.getValueInRange(monaco.Range.fromPositions(startPos, probeEnd),
    normalizeEol ? monaco.editor.EndOfLinePreference.LF : monaco.editor.EndOfLinePreference.TextDefined);
  let length = Math.min(cap, available.length);
  const left = available.charCodeAt(length - 1), right = available.charCodeAt(length);
  // 保持 CRLF 及 Unicode 代理对完整，下一页从同一字符边界继续。
  if ((left === 13 && right === 10) || (left >= 0xd800 && left <= 0xdbff && right >= 0xdc00 && right <= 0xdfff)) length--;
  const content = available.slice(0, length);
  const next = start + length + (extraEolUnit ? content.split("\n").length - 1 : 0);
  return {
    start_line: first > totalLines ? first : startPos.lineNumber,
    end_line: length ? model.getPositionAt(next - 1).lineNumber : null,
    total_lines: totalLines,
    content_chars: to - from - extraEolUnit * Math.max(0, last - first),
    returned_chars: length,
    truncated: first > 1 || last < totalLines || start > from || next < to,
    next_cursor: next < to ? btoa(JSON.stringify([revision, first, last, normalizeEol, next])) : null,
    content,
  };
}

async function aiToolSearchText({ query, path = "", max_results: maxResults = 30 } = {}) {
  if (typeof query !== "string" || !query) throw new Error("query is required");
  if (/[\r\n]/.test(query)) throw new Error("search_text requires a single-line query. Search for one distinctive line.");
  const workspace = captureWorkspace();
  const rawPath = String(path || "").trim();
  const scope = rawPath && rawPath !== "." ? normalizeWorkspacePath(rawPath) : "";
  const roots = scope ? [findNodeByPath(tree.value, scope)].filter(Boolean) : tree.value;
  if (!roots.length && scope) throw new Error(`Path not found: ${scope}`);

  const nodes = flattenTree(roots, AI_TOOL_SEARCH_MAX_NODES + 1);
  const reasons = [];
  if (nodes.length > AI_TOOL_SEARCH_MAX_NODES) {
    nodes.pop();
    reasons.push("node_limit");
  }
  const fileNodes = nodes.filter((node) => node.kind === "file" && !isImageEntry(node));
  const limit = Math.max(1, Math.min(Math.floor(Number(maxResults)) || 30, 100));
  const results = [];
  let scanned = 0, skipped = 0;
  search: for (const [index, node] of fileNodes.entries()) {
    let text;
    try {
      if (isExternalWritePath(node.path, workspace.generation)) {
        skipped++;
        continue;
      }
      text = await readSearchText(workspace, node);
      assertCurrentWorkspace(workspace);
      if (text === null) continue;
    } catch (error) {
      assertCurrentWorkspace(workspace);
      if (error.code === "NOT_TEXT") continue;
      skipped++;
      continue;
    }
    scanned++;
    if (!text.includes(query)) continue;
    // 按行扫描，达到结果上限即可结束，无需为整个大文件分配行数组。
    let line = 0;
    for (const match of text.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)) {
      line++;
      const content = match[0];
      if (!content.includes(query)) continue;
      const clipped = clipAiToolText(content.trim(), AI_TOOL_SEARCH_LINE_MAX_CHARS);
      results.push({ path: node.path, line, ...clipped });
      if (results.length === limit) {
        if (match.index + content.length < text.length || index + 1 < fileNodes.length) reasons.push("max_results");
        break search;
      }
    }
  }
  if (skipped) reasons.push("unreadable_files");
  const complete = !reasons.length;
  const coverage = complete ? tr("ai.summary.searchComplete") : tr("ai.summary.searchPartial", { reasons: reasons.map((reason) => tr(`ai.summary.searchReason.${reason}`)).join(", ") });
  return { summary: tr("ai.summary.search", { count: results.length, path: scope || ".", query, scanned, skipped, coverage }), complete, incomplete_reasons: reasons, scanned_files: scanned, skipped_files: skipped, results };
}

async function aiToolRunJavaScript({ reason, code, entry_file: entryFile, format, resolve_from: resolveFrom, cwd, input = {}, env, args, dependencies, registry_url: registryUrl, credentials, proxy_options: proxyOptions = {}, input_files: inputFiles, output_files: outputFiles, output_directories: outputDirectories, timeout_ms: timeoutMs, request_timeout_ms: requestTimeoutMs } = {}, signal, session = getActiveAiSession()) {
  throwIfAiAborted(signal);
  const startedAt = performance.now();
  const logs = [];
  const normalizedReason = String(reason || "").trim();
  let credentialSelection;
  let prepareNetwork;

  try {
    if (!normalizedReason) throw createAiJavaScriptError("REASON_REQUIRED", "reason is required", { phase: "preflight" });
    const hasCode = code !== undefined && code !== null;
    const rawEntryFile = String(entryFile || "").trim();
    if (hasCode === Boolean(rawEntryFile)) throw createAiJavaScriptError("INVALID_ENTRY", "Provide exactly one of code or entry_file", { phase: "preflight" });
    const script = hasCode ? String(code) : undefined;
    if (hasCode && !script.trim()) throw createAiJavaScriptError("SCRIPT_REQUIRED", "JavaScript code is required", { phase: "preflight" });
    if (hasCode && script.length > AI_JAVASCRIPT_MAX_CODE_CHARS) throw createAiJavaScriptError("SCRIPT_TOO_LARGE", `JavaScript code is too large: ${script.length} chars`, { phase: "preflight", size: script.length, maxSize: AI_JAVASCRIPT_MAX_CODE_CHARS });
    if (!window.Worker || !window.MessageChannel) throw createAiJavaScriptError("WORKER_UNAVAILABLE", "Web Worker is not available in this browser");

    const timeout = normalizeAiJavaScriptTimeout(timeoutMs, "timeout_ms");
    const requestTimeout = Math.min(normalizeAiJavaScriptTimeout(requestTimeoutMs, "request_timeout_ms"), timeout);
    const normalizedFormat = normalizeAiJavaScriptFormat(format);
    const normalizedEntryFile = rawEntryFile ? normalizeAiJavaScriptPath(rawEntryFile) : "";
    const normalizedResolveFrom = normalizeAiJavaScriptDirectory(resolveFrom, "resolve_from");
    const normalizedCwd = normalizeAiJavaScriptDirectory(cwd, "cwd");
    const normalizedEnv = normalizeAiJavaScriptEnv(env);
    const normalizedArgs = normalizeAiJavaScriptArgs(args);
    const normalizedDependencies = normalizeAiJavaScriptDependencies(dependencies);
    const normalizedRegistryUrl = normalizeAiJavaScriptRegistryUrl(String(registryUrl || "").trim() || settings.ai.npmRegistryUrl);
    const normalizedInputs = normalizeAiJavaScriptInputs(inputFiles);
    const normalizedOutputFiles = normalizeAiJavaScriptOutputFiles(outputFiles);
    const normalizedOutputDirectories = normalizeAiJavaScriptOutputDirectories(outputDirectories);
    credentialSelection = aiCredentialStore.select(credentials);

    const requiresWorkspace = Boolean(normalizedEntryFile || normalizedInputs.length || normalizedOutputFiles.length || normalizedOutputDirectories.length);
    if (requiresWorkspace && !isWorkspaceLoaded()) {
      throw createAiJavaScriptError("WORKSPACE_REQUIRED", "Workspace files require an open workspace", { phase: "preflight" });
    }
    const workspace = isWorkspaceLoaded() ? captureWorkspace() : null;
    const maxReadBytes = workspace?.session?.fileSystem.policy.maxMemoryReadBytes ?? normalizeMemoryLimit(settings.maxMemoryReadBytes, DEFAULT_MAX_MEMORY_READ_BYTES);
    const maxWriteBytes = workspace?.session?.fileSystem.policy.maxMemoryWriteBytes ?? normalizeMemoryLimit(settings.maxMemoryWriteBytes, DEFAULT_MAX_MEMORY_WRITE_BYTES);
    const limits = {
      maxInputFileBytes: maxReadBytes,
      maxInputTotalBytes: maxReadBytes,
      maxDownloadBytes: maxReadBytes,
      maxDownloadTotalBytes: maxReadBytes,
      maxOutputFileBytes: maxWriteBytes,
      maxOutputTotalBytes: maxWriteBytes,
    };

    if (workspace) validateAiJavaScriptOutputDeclarations(normalizedOutputFiles, normalizedOutputDirectories, workspace);
    const loadedInputs = workspace ? await loadAiJavaScriptInputs(normalizedInputs, workspace, limits, signal) : [];
    throwIfAiAborted(signal);
    const proxy = isBackendEnabled();
    const backendBaseUrl = proxy ? getBackendBaseUrl() : "";
    const webBaseUrl = new URL(CODE_EDITOR_WEB_PATH, window.location.origin).toString();
    const requestProxy = new RequestProxy(backendBaseUrl, { baseUrl: webBaseUrl });
    prepareNetwork = new NetworkLimit(requestProxy, {
      baseUrl: webBaseUrl,
      maxRequestCount: AI_JAVASCRIPT_MAX_PREPARE_REQUEST_COUNT,
      maxResponseBytes: maxReadBytes,
      maxResponseTotalBytes: maxReadBytes,
      defaultTimeoutMs: Math.min(AI_JAVASCRIPT_DEFAULT_TIMEOUT_MS, timeout),
      maxTimeoutMs: timeout,
    });
    const prepareRunScript = await loadPrepareRunScript();
    const prepareStartedAt = performance.now();
    const prepared = await prepareRunScript({
      ...(hasCode ? { code: script } : { entryFile: normalizedEntryFile }),
      ...(normalizedFormat ? { format: normalizedFormat } : {}),
      resolveFrom: normalizedResolveFrom,
      cwd: normalizedCwd,
      input,
      env: { ...normalizedEnv, ...credentialSelection.values },
      args: normalizedArgs,
      dependencies: normalizedDependencies,
      inputFiles: loadedInputs.map((file) => ({ path: file.path, type: file.type, content: file.content, mimeType: file.mimeType })),
      signal,
    }, {
      workspace: workspace ? createAiRunScriptWorkspace(workspace) : null,
      fetch: prepareNetwork.fetch,
      registryUrl: normalizedRegistryUrl || undefined,
      limits: {
        maxSourceBytes: maxReadBytes,
        maxTotalBytes: maxReadBytes,
        maxDownloadBytes: maxReadBytes,
        maxDownloadTotalBytes: maxReadBytes,
      },
      signal,
    });
    prepareNetwork.assertHealthy();
    const prepareElapsedMs = Math.round(performance.now() - prepareStartedAt);
    if (workspace) assertCurrentWorkspace(workspace);

    const data = await runAiNodeWorker({
      prepared,
      outputFiles: normalizedOutputFiles,
      outputDirectories: normalizedOutputDirectories,
      fileLimits: {
        maxReadBytes,
        maxWriteBytes,
        maxEntryCount: Math.max(40_000, prepared.files.length * 3 + AI_JAVASCRIPT_MAX_FILE_COUNT * 3),
      },
      outputLimits: {
        maxOutputFileBytes: maxWriteBytes,
        maxOutputTotalBytes: maxWriteBytes,
        maxOutputFileCount: AI_JAVASCRIPT_MAX_FILE_COUNT,
      },
      network: {
        serverUrl: backendBaseUrl,
        baseUrl: webBaseUrl,
        useTargetOrigin: proxyOptions?.use_target_origin === true,
        useTargetReferer: proxyOptions?.use_target_referer === true,
        limits: {
          maxRequestCount: AI_JAVASCRIPT_MAX_REQUEST_COUNT,
          maxResponseBytes: maxReadBytes,
          maxResponseTotalBytes: maxReadBytes,
          defaultTimeoutMs: requestTimeout,
          maxTimeoutMs: timeout,
        },
      },
      logging: {
        maxEntries: AI_JAVASCRIPT_MAX_LOGS,
        serialization: {
          maxStringLength: AI_TOOL_OUTPUT_DEFAULT_MAX_CHARS,
          maxCollectionItems: AI_JAVASCRIPT_MAX_RESULT_COLLECTION_ITEMS,
          maxDepth: AI_JAVASCRIPT_MAX_RESULT_DEPTH,
        },
      },
      serialization: {
        maxStringLength: AI_TOOL_OUTPUT_DEFAULT_MAX_CHARS,
        maxCollectionItems: AI_JAVASCRIPT_MAX_RESULT_COLLECTION_ITEMS,
        maxDepth: AI_JAVASCRIPT_MAX_RESULT_DEPTH,
      },
    }, {
      signal,
      timeoutMs: timeout,
      onLog: (log) => logs.push(log),
    });

    if (!data.ok) {
      return {
        ok: false,
        summary: appendAiToolPurpose(tr("ai.javascriptFailed", { message: data.error?.message || "Unknown error" }), normalizedReason),
        reason: normalizedReason,
        error: serializeAiJavaScriptError(data.error),
        recovery_hint: getAiJavaScriptFailureRecoveryHint(data.error),
        logs,
        log_stats: data.logStats,
        network: data.network,
        prepare_network: prepareNetwork.getUsage(),
        prepare_elapsed_ms: prepareElapsedMs,
        execute_elapsed_ms: data.elapsedMs || 0,
        elapsed_ms: Math.round(performance.now() - startedAt),
        requested_credentials: credentialSelection.requested,
        missing_credentials: credentialSelection.missing,
      };
    }

    if (workspace) assertCurrentWorkspace(workspace);
    const validatedOutputs = workspace
      ? validateAiJavaScriptOutputs(data.outputFiles, normalizedOutputFiles, normalizedOutputDirectories, workspace, limits)
      : [];
    const stagedFiles = workspace
      ? await stageAiJavaScriptOutputs(validatedOutputs, workspace, session, signal)
      : [];
    const filesSummary = stagedFiles.length ? `${tr("ai.javascriptProducedFiles", { count: stagedFiles.length })}: ${stagedFiles.map((file) => `${file.path}${file.dirty ? ` (${tr("status.unsaved")})` : ""}`).join(", ")}` : "";
    return {
      ok: true,
      summary: appendAiToolPurpose(tr("ai.javascriptCompleted", { elapsed: data.elapsedMs || 0, exitCode: data.exitCode || 0, files: filesSummary }), normalizedReason),
      reason: normalizedReason,
      result: data.result,
      exit_code: data.exitCode || 0,
      entry_path: prepared.entryPath,
      format: prepared.format,
      logs,
      log_stats: data.logStats,
      network: data.network,
      prepare_network: prepareNetwork.getUsage(),
      files: stagedFiles,
      prepare_elapsed_ms: prepareElapsedMs,
      execute_elapsed_ms: data.elapsedMs || 0,
      elapsed_ms: Math.round(performance.now() - startedAt),
      requested_credentials: credentialSelection.requested,
      missing_credentials: credentialSelection.missing,
    };
  } catch (error) {
    prepareNetwork?.abortAll(error);
    if (error?.name === "AbortError") throw error;
    const errorResult = aiJavaScriptErrorResult(error);
    return {
      ...errorResult,
      summary: appendAiToolPurpose(tr("ai.javascriptFailed", { message: errorResult.summary }), normalizedReason),
      reason: normalizedReason,
      logs,
      elapsed_ms: Math.round(performance.now() - startedAt),
      requested_credentials: credentialSelection?.requested || [],
      missing_credentials: credentialSelection?.missing || [],
      prepare_network: prepareNetwork?.getUsage?.() || { requestCount: 0, responseBytes: 0 },
    };
  }
}

function loadPrepareRunScript() {
  if (!prepareRunScriptPromise) {
    prepareRunScriptPromise = import("@/shared/node-worker/run-script-preparer.js").then((module) => module.prepareRunScript).catch((error) => {
      prepareRunScriptPromise = null;
      throw error;
    });
  }
  return prepareRunScriptPromise;
}

function createAiJavaScriptError(code, message, details = {}) {
  const error = new Error(message);
  error.code = code;
  Object.entries(details).forEach(([key, value]) => {
    if (value !== undefined) error[key] = value;
  });
  return error;
}

function normalizeAiJavaScriptTimeout(value, parameter) {
  if (value === undefined || value === null || value === "") return AI_JAVASCRIPT_DEFAULT_TIMEOUT_MS;
  const timeout = Number(value);
  if (!Number.isFinite(timeout) || timeout <= 0) throw createAiJavaScriptError("INVALID_TIMEOUT", `${parameter} must be a positive finite number`, { phase: "preflight" });
  return Math.min(Math.ceil(timeout), AI_JAVASCRIPT_MAX_TIMEOUT_MS);
}

function serializeAiJavaScriptError(error) {
  const source = error && typeof error === "object" ? error : {};
  const result = {
    name: source.name || "Error",
    code: source.code || "SCRIPT_ERROR",
    message: source.message || String(error),
  };
  [
    ["phase", "phase"],
    ["path", "path"],
    ["url", "url"],
    ["operation", "operation"],
    ["size", "size"],
    ["maxSize", "max_size"],
    ["requestAborted", "request_aborted"],
    ["partialFileDiscarded", "partial_file_discarded"],
    ["specifier", "specifier"],
    ["parent", "parent"],
    ["format", "format"],
    ["exitCode", "exit_code"],
    ["status", "status"],
    ["operations", "operations"],
    ["filename", "filename"],
    ["lineno", "line"],
    ["colno", "column"],
  ].forEach(([sourceKey, resultKey]) => {
    if (source[sourceKey] !== undefined) result[resultKey] = source[sourceKey];
  });
  if (source.stack) result.stack = String(source.stack).slice(0, AI_TOOL_OUTPUT_DEFAULT_MAX_CHARS);
  return result;
}

function evaluateAiJavaScriptSize({ itemSize, currentTotal = 0, itemLimit, totalLimit, phase }) {
  const size = Number(itemSize) || 0;
  const total = currentTotal + size;
  if (size > itemLimit) return { total, violation: { phase, size, maxSize: itemLimit } };
  if (total > totalLimit) return { total, violation: { phase: `${phase}-total`, size: total, maxSize: totalLimit } };
  return { total, violation: null };
}

function resolveAiJavaScriptOutputPolicy(path, outputFiles, outputDirectories) {
  const exact = outputFiles.find((item) => item.path === path);
  if (exact) return exact;
  return outputDirectories
    .filter((item) => item.path === "" ? path !== "" : path !== item.path && path.startsWith(`${item.path}/`))
    .sort((left, right) => right.path.length - left.path.length)[0] || null;
}

function getAiJavaScriptOutputConflict(existingKind, overwrite) {
  if (existingKind === "directory") return "OUTPUT_PATH_TYPE_CONFLICT";
  if (existingKind === "file" && !overwrite) return "FILE_ALREADY_EXISTS";
  return "";
}

function isAiJavaScriptTextOutput(path, type, mimeType) {
  return type === "text" || FileUtils.isTextFile({ name: path, type: mimeType });
}

function aiJavaScriptErrorResult(error) {
  const serialized = serializeAiJavaScriptError(error);
  return { ok: false, summary: serialized.message, error: serialized, recovery_hint: getAiJavaScriptFailureRecoveryHint(error), files_written: [] };
}

function getAiJavaScriptFailureRecoveryHint(error) {
  if (error?.code === "UNSUPPORTED_ESM_CYCLE") {
    return "This package's ESM graph contains a cycle that the browser runtime cannot load. If the package also exports CommonJS, retry with format commonjs and require(); otherwise explain the limitation.";
  }
  return AI_JAVASCRIPT_FAILURE_RECOVERY_HINT;
}

function normalizeAiJavaScriptArray(value, field) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw createAiJavaScriptError("INVALID_ARGUMENT", `${field} must be an array`, { phase: "preflight" });
  if (value.length > AI_JAVASCRIPT_MAX_FILE_COUNT) throw createAiJavaScriptError("FILE_COUNT_EXCEEDED", `${field} exceeds ${AI_JAVASCRIPT_MAX_FILE_COUNT} entries`, { phase: "preflight", size: value.length, maxSize: AI_JAVASCRIPT_MAX_FILE_COUNT });
  return value;
}

function normalizeAiJavaScriptPath(value, phase = "preflight") {
  const raw = String(value || "").trim();
  if (!raw) throw createAiJavaScriptError("INVALID_FILE_PATH", "File path is required", { phase, path: raw });
  if (/^(?:[\\/]|[A-Za-z]:[\\/])/.test(raw)) throw createAiJavaScriptError("INVALID_FILE_PATH", `Absolute file paths are not allowed: ${raw}`, { phase, path: raw });
  try {
    return normalizeWorkspacePath(raw);
  } catch (error) {
    if (!error.code) error.code = "INVALID_FILE_PATH";
    if (!error.phase) error.phase = phase;
    if (!error.path) error.path = raw;
    throw error;
  }
}

function normalizeAiJavaScriptDirectory(value, field) {
  const raw = String(value || "").trim();
  if (!raw || raw === ".") return "";
  try {
    return normalizeAiJavaScriptPath(raw);
  } catch (error) {
    if (!error.operation) error.operation = field;
    throw error;
  }
}

function normalizeAiJavaScriptFormat(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw || raw === "auto") return raw;
  const aliases = { cjs: "commonjs", esm: "module", mjs: "module", iife: "global", script: "global" };
  const format = aliases[raw] || raw;
  if (!["commonjs", "module", "umd", "global"].includes(format)) {
    throw createAiJavaScriptError("INVALID_MODULE_FORMAT", `Unsupported module format: ${value}`, { phase: "preflight", format: raw });
  }
  return format;
}

function normalizeAiJavaScriptEnv(value) {
  if (value == null) return {};
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw createAiJavaScriptError("INVALID_ARGUMENT", "env must be an object", { phase: "preflight" });
  }
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [String(name), String(item ?? "")]));
}

function normalizeAiJavaScriptArgs(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) throw createAiJavaScriptError("INVALID_ARGUMENT", "args must be an array", { phase: "preflight" });
  if (value.length > AI_JAVASCRIPT_MAX_FILE_COUNT) {
    throw createAiJavaScriptError("ARGUMENT_COUNT_EXCEEDED", `args exceeds ${AI_JAVASCRIPT_MAX_FILE_COUNT} entries`, {
      phase: "preflight",
      size: value.length,
      maxSize: AI_JAVASCRIPT_MAX_FILE_COUNT,
    });
  }
  return value.map(String);
}

function normalizeAiJavaScriptDependencies(value) {
  const dependencies = normalizeAiJavaScriptArray(value, "dependencies").map((item) => String(item || "").trim());
  if (dependencies.some((item) => !item)) throw createAiJavaScriptError("INVALID_NPM_SPECIFIER", "dependencies entries must be non-empty npm package specifications", { phase: "preflight" });
  return [...new Set(dependencies)];
}

function normalizeAiJavaScriptRegistryUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw createAiJavaScriptError("INVALID_REGISTRY_URL", `Invalid registry_url: ${raw}`, { phase: "preflight", url: raw });
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw createAiJavaScriptError("INVALID_REGISTRY_URL", `registry_url must be an HTTP/HTTPS base URL without credentials, query, or hash: ${raw}`, { phase: "preflight", url: raw });
  }
  return url.href.replace(/\/+$/, "");
}

function createAiRunScriptWorkspace(workspace) {
  const activeSession = workspace.session;
  return {
    policy: activeSession.policy,
    async stat(path, options = {}) {
      throwIfAiAborted(options.signal);
      assertCurrentWorkspace(workspace);
      return activeSession.stat(path, options);
    },
    async list(path, options = {}) {
      throwIfAiAborted(options.signal);
      assertCurrentWorkspace(workspace);
      return activeSession.list(path, options);
    },
    async readText(path, options = {}) {
      throwIfAiAborted(options.signal);
      assertCurrentWorkspace(workspace);
      if ((options.view || "effective") === "effective") {
        const opened = openFiles.get(path);
        if (opened?.deleted) throw createAiJavaScriptError("FILE_NOT_FOUND", `File is marked for deletion: ${path}`, { phase: "prepare", path });
        if (opened && isTextFileState(opened)) {
          assertOpenFileMemoryRead(opened);
          return opened.model.getValue();
        }
      }
      return activeSession.readText(path, options);
    },
    async readBlob(path, options = {}) {
      throwIfAiAborted(options.signal);
      assertCurrentWorkspace(workspace);
      if ((options.view || "effective") === "effective") {
        const opened = openFiles.get(path);
        if (opened?.deleted) throw createAiJavaScriptError("FILE_NOT_FOUND", `File is marked for deletion: ${path}`, { phase: "prepare", path });
        if (opened && isTextFileState(opened)) {
          assertOpenFileMemoryRead(opened);
          const mimeType = (opened.mimeType || getMimeType(path, "text/plain")).split(";")[0];
      return new Blob([opened.model.getValue()], { type: `${mimeType};charset=utf-8` });
        }
        const blob = opened ? getActiveBlobFile(opened) : null;
        if (blob) {
          activeSession.policy?.assertMemoryRead(path, blob.size);
          return blob;
        }
      }
      return activeSession.readBlob(path, options);
    },
  };
}

function normalizeAiJavaScriptInputs(value) {
  const paths = new Set();
  return normalizeAiJavaScriptArray(value, "input_files").map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw createAiJavaScriptError("INVALID_ARGUMENT", "Each input_files entry must be an object", { phase: "preflight" });
    const path = normalizeAiJavaScriptPath(item.path);
    if (paths.has(path)) throw createAiJavaScriptError("DUPLICATE_FILE_PATH", `Duplicate input file: ${path}`, { phase: "preflight", path });
    paths.add(path);
    const type = String(item.type || "text").toLowerCase();
    const view = String(item.view || "effective").toLowerCase();
    if (!["text", "bytes"].includes(type)) throw createAiJavaScriptError("INVALID_FILE_TYPE", `Unsupported input type for ${path}: ${type}`, { phase: "preflight", path });
    if (!["effective", "base"].includes(view)) throw createAiJavaScriptError("INVALID_FILE_VIEW", `Unsupported input view for ${path}: ${view}`, { phase: "preflight", path });
    return { path, type, view };
  });
}

function normalizeAiJavaScriptOutputFiles(value) {
  const paths = new Set();
  return normalizeAiJavaScriptArray(value, "output_files").map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw createAiJavaScriptError("INVALID_ARGUMENT", "Each output_files entry must be an object", { phase: "preflight" });
    const path = normalizeAiJavaScriptPath(item.path);
    if (paths.has(path)) throw createAiJavaScriptError("DUPLICATE_FILE_PATH", `Duplicate output file: ${path}`, { phase: "preflight", path });
    paths.add(path);
    const type = item.type == null ? "" : String(item.type).toLowerCase();
    if (type && !["text", "bytes"].includes(type)) throw createAiJavaScriptError("INVALID_FILE_TYPE", `Unsupported output type for ${path}: ${type}`, { phase: "preflight", path });
    return { path, type, overwrite: item.overwrite === true };
  });
}

function normalizeAiJavaScriptOutputDirectories(value) {
  const paths = new Set();
  return normalizeAiJavaScriptArray(value, "output_directories").map((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw createAiJavaScriptError("INVALID_ARGUMENT", "Each output_directories entry must be an object", { phase: "preflight" });
    const rawPath = String(item.path || "").trim();
    if (!rawPath) throw createAiJavaScriptError("INVALID_FILE_PATH", "output_directories path is required; use '.' for the workspace root", { phase: "preflight", path: rawPath });
    const path = rawPath === "." ? "" : normalizeAiJavaScriptPath(rawPath);
    if (paths.has(path)) throw createAiJavaScriptError("DUPLICATE_FILE_PATH", `Duplicate output directory: ${path}`, { phase: "preflight", path });
    paths.add(path);
    return { path, overwrite: item.overwrite === true };
  }).sort((left, right) => right.path.length - left.path.length);
}

function validateAiJavaScriptOutputDeclarations(outputFiles, outputDirectories, workspace) {
  assertCurrentWorkspace(workspace);
  const exactPaths = new Set(outputFiles.map((item) => item.path));
  outputDirectories.forEach((directory) => {
    if (exactPaths.has(directory.path)) throw createAiJavaScriptError("OUTPUT_PATH_CONFLICT", `Output path is declared as both file and directory: ${directory.path}`, { phase: "preflight", path: directory.path });
    const node = findNodeByPath(tree.value, directory.path);
    if (node?.kind === "file") throw createAiJavaScriptError("OUTPUT_PATH_TYPE_CONFLICT", `Output directory path is a file: ${directory.path}`, { phase: "preflight", path: directory.path });
    assertFilePathAncestors(directory.path);
  });
  outputFiles.forEach((file) => {
    const node = findNodeByPath(tree.value, file.path);
    if (node?.kind === "directory") throw createAiJavaScriptError("OUTPUT_PATH_TYPE_CONFLICT", `Output file path is a directory: ${file.path}`, { phase: "preflight", path: file.path });
    assertFilePathAncestors(file.path);
  });
}

async function loadAiJavaScriptInputs(inputs, workspace, limits, signal) {
  const loaded = [];
  let totalSize = 0;
  for (const input of inputs) {
    throwIfAiAborted(signal);
    assertCurrentWorkspace(workspace);
    const opened = openFiles.get(input.path);
    const node = findNodeByPath(tree.value, input.path) || findNodeByPath(diskTree.value, input.path);
    if (!opened && (!node || node.kind !== "file")) throw createAiJavaScriptError("FILE_NOT_FOUND", `File not found: ${input.path}`, { phase: "input", path: input.path });
    let content;
    let size;
    let mimeType;
    try {
      if (input.type === "text") {
        if (input.view === "effective") {
          const file = await ensureFileState(input.path, { closed: true, workspace });
          if (file.deleted) throw createAiJavaScriptError("FILE_NOT_FOUND", `File is marked for deletion: ${input.path}`, { phase: "input", path: input.path });
          content = file.model.getValue();
          size = workspace.session.fileSystem.policy.getTextSize(content);
          mimeType = file.mimeType || getMimeType(input.path, "text/plain;charset=utf-8");
          workspace.session.fileSystem.policy.assertMemoryRead(input.path, size);
        } else {
          content = await workspace.session.readText(input.path, { view: "base" });
          size = workspace.session.fileSystem.policy.getTextSize(content);
          mimeType = getMimeType(input.path, "text/plain;charset=utf-8");
        }
      } else {
        const blob = await readWorkspaceInputBlob(input.path, input.view, workspace);
        size = blob.size;
        mimeType = blob.type || getMimeType(input.path);
        content = await blob.arrayBuffer();
      }
    } catch (error) {
      if (error?.code === FileTooLargeError.code && !error.phase) error.phase = "input";
      throw error;
    }
    const budget = evaluateAiJavaScriptSize({ itemSize: size, currentTotal: totalSize, itemLimit: limits.maxInputFileBytes, totalLimit: limits.maxInputTotalBytes, phase: "input" });
    totalSize = budget.total;
    if (budget.violation) throw new FileTooLargeError(input.path, { ...budget.violation, operation: budget.violation.phase === "input" ? "run_javascript input" : "run_javascript total input" });
    loaded.push({ ...input, content, size, mimeType });
  }
  return loaded;
}

async function readWorkspaceInputBlob(path, view, workspace) {
  assertCurrentWorkspace(workspace);
  if (view === "base") return workspace.session.readBlob(path, { view: "base" });
  const opened = openFiles.get(path);
  if (opened) {
    if (opened.deleted) throw createAiJavaScriptError("FILE_NOT_FOUND", `File is marked for deletion: ${path}`, { phase: "input", path });
    if (isTextFileState(opened)) {
      assertOpenFileMemoryRead(opened);
      const mimeType = (opened.mimeType || getMimeType(path, "text/plain")).split(";")[0];
      return new Blob([opened.model.getValue()], { type: `${mimeType};charset=utf-8` });
    }
    const blob = getActiveBlobFile(opened);
    if (blob) {
      workspace.session.fileSystem.policy.assertMemoryRead(path, blob.size);
      return blob;
    }
  }
  const node = findNodeByPath(tree.value, path);
  if (!node || node.kind !== "file") throw createAiJavaScriptError("FILE_NOT_FOUND", `File not found: ${path}`, { phase: "input", path });
  return workspace.session.readBlob(path, { view: "effective" });
}

function getAiJavaScriptExistingPath(path) {
  const file = openFiles.get(path);
  const node = findNodeByPath(tree.value, path) || findNodeByPath(diskTree.value, path);
  if (node?.kind === "directory") return { exists: true, kind: "directory", file, node };
  if (file || node?.kind === "file") return { exists: true, kind: "file", file, node };
  return { exists: false, kind: "", file: null, node: null };
}

function validateAiJavaScriptOutputs(workerOutputs, outputFiles, outputDirectories, workspace, limits) {
  assertCurrentWorkspace(workspace);
  if (!Array.isArray(workerOutputs)) throw createAiJavaScriptError("INVALID_WORKER_OUTPUT", "Worker output_files must be an array", { phase: "output" });
  if (workerOutputs.length > AI_JAVASCRIPT_MAX_FILE_COUNT) throw createAiJavaScriptError("OUTPUT_FILE_COUNT_EXCEEDED", `Output exceeds ${AI_JAVASCRIPT_MAX_FILE_COUNT} files`, { phase: "output", size: workerOutputs.length, maxSize: AI_JAVASCRIPT_MAX_FILE_COUNT });
  const paths = new Set();
  const validated = [];
  let totalSize = 0;
  for (const output of workerOutputs) {
    if (!output || typeof output !== "object") throw createAiJavaScriptError("INVALID_WORKER_OUTPUT", "Invalid Worker output file", { phase: "output" });
    const path = normalizeAiJavaScriptPath(output.path, "output");
    if (paths.has(path)) throw createAiJavaScriptError("DUPLICATE_FILE_PATH", `Duplicate Worker output: ${path}`, { phase: "output", path });
    paths.add(path);
    const declaration = resolveAiJavaScriptOutputPolicy(path, outputFiles, outputDirectories);
    if (!declaration) throw createAiJavaScriptError("OUTPUT_PATH_NOT_DECLARED", `Output path is not declared: ${path}`, { phase: "output", path });
    const type = String(output.type || "").toLowerCase();
    if (!["text", "bytes"].includes(type)) throw createAiJavaScriptError("INVALID_FILE_TYPE", `Invalid output type for ${path}: ${type}`, { phase: "output", path });
    if (declaration.type && declaration.type !== type) throw createAiJavaScriptError("OUTPUT_TYPE_CONFLICT", `Output type does not match declaration: ${path}`, { phase: "output", path });
    let content;
    let size;
    let mimeType = String(output.mimeType || getMimeType(path, type === "text" ? "text/plain;charset=utf-8" : "application/octet-stream"));
    if (type === "text") {
      content = String(output.content ?? "");
      size = workspace.session.fileSystem.policy.getTextSize(content);
    } else {
      if (!(output.content instanceof Uint8Array) && !(output.content instanceof ArrayBuffer)) throw createAiJavaScriptError("INVALID_BINARY_DATA", `Invalid binary output: ${path}`, { phase: "output", path });
      content = output.content instanceof Uint8Array ? output.content : new Uint8Array(output.content);
      size = content.byteLength;
    }
    const budget = evaluateAiJavaScriptSize({ itemSize: size, currentTotal: totalSize, itemLimit: limits.maxOutputFileBytes, totalLimit: limits.maxOutputTotalBytes, phase: "output" });
    totalSize = budget.total;
    if (budget.violation) throw new FileTooLargeError(path, { ...budget.violation, operation: budget.violation.phase === "output" ? "run_javascript output" : "run_javascript total output" });
    const existing = getAiJavaScriptExistingPath(path);
    const conflict = getAiJavaScriptOutputConflict(existing.kind, declaration.overwrite === true);
    if (conflict === "OUTPUT_PATH_TYPE_CONFLICT") throw createAiJavaScriptError(conflict, `Output file path is a directory: ${path}`, { phase: "output", path });
    if (conflict === "FILE_ALREADY_EXISTS") throw createAiJavaScriptError(conflict, `Output file already exists: ${path}`, { phase: "output", path });
    const textOutput = isAiJavaScriptTextOutput(path, type, mimeType);
    if (existing.exists && textOutput && existing.file && !isTextFileState(existing.file)) throw createAiJavaScriptError("OUTPUT_TYPE_CONFLICT", `Existing output file is not text: ${path}`, { phase: "output", path });
    if (existing.exists && textOutput && !existing.file && existing.node && !isKnownTextEntry(existing.node)) throw createAiJavaScriptError("OUTPUT_TYPE_CONFLICT", `Existing output file is not text: ${path}`, { phase: "output", path });
    if (existing.exists && !textOutput && existing.file && isTextFileState(existing.file)) throw createAiJavaScriptError("OUTPUT_TYPE_CONFLICT", `Existing output file is text: ${path}`, { phase: "output", path });
    if (existing.exists && !textOutput && !existing.file && existing.node && isKnownTextEntry(existing.node)) throw createAiJavaScriptError("OUTPUT_TYPE_CONFLICT", `Existing output file is text: ${path}`, { phase: "output", path });
    if (existing.exists && type === "bytes" && !textOutput) {
      const existingIsImage = existing.file?.fileType === "image" || (!existing.file && isImageEntry(existing.node));
      const outputIsImage = FileUtils.isImageFile({ name: path, type: mimeType });
      if (existingIsImage !== outputIsImage) throw createAiJavaScriptError("OUTPUT_TYPE_CONFLICT", `Existing output file binary type does not match: ${path}`, { phase: "output", path });
    }
    validated.push({ path, type, content, size, mimeType, textOutput, overwrite: declaration.overwrite === true, created: !existing.exists });
  }
  validated.forEach((output) => {
    let parent = getParentFilePath(output.path);
    while (parent) {
      if (paths.has(parent)) throw createAiJavaScriptError("OUTPUT_PATH_TYPE_CONFLICT", `Output file is also a parent path: ${parent}`, { phase: "output", path: parent });
      if (getAiJavaScriptExistingPath(parent).kind === "file") throw createAiJavaScriptError("OUTPUT_PATH_TYPE_CONFLICT", `Output parent path is a file: ${parent}`, { phase: "output", path: parent });
      parent = getParentFilePath(parent);
    }
  });
  return validated;
}

async function stageAiJavaScriptOutputs(outputs, workspace, session, signal) {
  const files = [];
  for (const output of outputs) {
    throwIfAiAborted(signal);
    assertCurrentWorkspace(workspace);
    let file;
    if (output.textOutput) {
      const content = output.type === "text"
        ? output.content
        : await FileUtils.blobToText(new Blob([output.content], { type: output.mimeType }));
      const result = await aiToolWriteFile({ path: output.path, content }, session);
      files.push({ path: output.path, type: output.type, size: output.size, mime_type: output.mimeType, created: result.created, dirty: result.dirty });
      continue;
    }
    const blob = new Blob([output.content], { type: output.mimeType });
    if (FileUtils.isImageFile({ name: output.path, type: output.mimeType })) {
      file = await stageImageFile({ path: output.path, blob, session, signal, createOnly: output.created, activate: false, workspace });
    } else {
      file = await stageBinaryFile({ path: output.path, blob, session, signal, workspace });
    }
    files.push({ path: output.path, type: "bytes", size: output.size, mime_type: output.mimeType, created: output.created, dirty: file.dirty });
  }
  return files;
}

async function aiToolRequestProxy({ url, method = "GET", headers = {}, body, credentials, proxy_options: proxyOptions = {}, include_headers: includeHeaders = false, filter_script: filterScript, max_chars: maxChars } = {}, signal) {
  throwIfAiAborted(signal);
  validateBackendEnabled();
  if (!url) throw new Error("url is required");
  const credentialSelection = aiCredentialStore.select(credentials);
  try {
    const resolvedUrl = aiCredentialStore.resolveTemplate(url, credentialSelection);
    const resolvedHeaders = Object.fromEntries(Object.entries(headers || {}).map(([name, value]) => [name, aiCredentialStore.resolveTemplate(value, credentialSelection)]));
    const resolvedBody = body == null ? body : aiCredentialStore.resolveTemplate(body, credentialSelection);
    const target = new URL(resolvedUrl);
    if (!["http:", "https:"].includes(target.protocol)) throw new Error("Only http and https URLs are supported");
    const requestMethod = String(method || "GET").trim().toUpperCase();
    if ((requestMethod === "GET" || requestMethod === "HEAD") && resolvedBody != null) throw new Error(`${requestMethod} requests cannot include a body`);

    const outputLimit = clampToolCharLimit(maxChars);
    const followRedirect = proxyOptions?.follow_redirect !== false;
    const enableCors = proxyOptions?.enable_cors !== false;
    const requestProxy = new RequestProxy(getBackendBaseUrl(), {
      enableCors,
      useTargetOrigin: proxyOptions?.use_target_origin === true,
      useTargetReferer: proxyOptions?.use_target_referer === true,
    });
    const response = await requestProxy.fetch(target, {
      method: requestMethod,
      headers: resolvedHeaders,
      body: requestMethod === "GET" || requestMethod === "HEAD" ? undefined : String(resolvedBody ?? ""),
      credentials: "omit",
      redirect: followRedirect ? "follow" : "manual",
      signal,
    });
    const text = await response.text();
    const responseHeaders = Object.fromEntries(response.headers);
    const contentType = response.headers.get("content-type") || "";
    const filterScriptText = String(filterScript || "").trim();
    const filtered = Boolean(filterScriptText);
    let clipped = clipAiToolText(text, outputLimit);
    let filterElapsedMs = 0;

    if (filtered) {
      const filterStartedAt = performance.now();
      clipped = await runFilterScript(filterScriptText, text, {
        maxChars: outputLimit,
        timeoutMs: AI_JAVASCRIPT_DEFAULT_TIMEOUT_MS,
        signal,
      });
      filterElapsedMs = Math.round(performance.now() - filterStartedAt);
    }

    const result = {
      ok: response.ok,
      summary: tr("ai.summary.proxy", { method: requestMethod, url: String(url), status: response.status, returned: clipped.returned_chars, total: clipped.text_chars, filter: filtered ? tr("ai.summary.filtered", { count: text.length }) : "" }),
      url: String(url),
      status: response.status,
      status_text: response.statusText,
      http_ok: response.ok,
      content_type: contentType,
      filtered,
      requested_credentials: credentialSelection.requested,
      missing_credentials: credentialSelection.missing,
      body_chars: clipped.text_chars,
      returned_chars: clipped.returned_chars,
      truncated: clipped.truncated,
      body: clipped.text,
    };
    if (filtered) {
      result.source_body_chars = text.length;
      result.filter_elapsed_ms = filterElapsedMs;
    }
    if (includeHeaders) result.headers = responseHeaders;
    return result;
  } catch (error) {
    throw error;
  }
}

function clampToolCharLimit(value, defaultValue = AI_TOOL_OUTPUT_DEFAULT_MAX_CHARS, maxValue = AI_TOOL_OUTPUT_HARD_MAX_CHARS) {
  return Math.max(AI_TOOL_OUTPUT_MIN_CHARS, Math.min(Number(value) || defaultValue, maxValue));
}

function aiToolGetSshConnections() {
  const connections = getAiExposedSshConfigs().map((connection) => formatAiSshConnection(connection, sshSessions.get(connection.id)));
  return { summary: tr("ai.summary.sshConnections", { count: connections.length, details: connections.map((connection) => `${formatAiSshTarget(connection)} (${tr(connection.active ? "ai.summary.sshConnected" : "ai.summary.sshDisconnected")})`).join("; ") || tr("ai.summary.none") }), connections };
}

async function aiToolOpenSshConnection(identifier) {
  const config = getAiExposedSshConfig(identifier);
  const session = await connectSshConfig(config);
  await waitForSshSessionConnected(session);
  const connection = formatAiSshConnection(config, session);
  return { summary: tr("ai.summary.sshOpened", { target: formatAiSshTarget(connection) }), connection };
}

async function waitForSshSessionConnected(session, timeoutMs = SSH_CONNECT_TIMEOUT_MS) {
  if (!session) throw new Error(tr("ssh.disconnected"));
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    if (session.connected) return session;
    if (session.connectFailed) throw new Error(session.failureReason || tr("ssh.connectFailed"));
    if (session.closing || session.ws?.readyState === WebSocket.CLOSED) throw new Error(tr("ssh.disconnected"));
    await delay(100);
  }
  throw new Error(tr("ssh.connectFailed"));
}

function aiToolActivateSshTerminal(identifier) {
  const config = getAiExposedSshConfig(identifier);
  const session = getActiveSshSessionForConfig(config);
  activateSshTerminal(config.id);
  const connection = formatAiSshConnection(config, session);
  return { summary: tr("ai.summary.sshActivated", { target: formatAiSshTarget(connection) }), connection };
}

function aiToolCloseSshConnection(identifier) {
  const config = getAiExposedSshConfig(identifier);
  const connection = formatAiSshConnection(config, sshSessions.get(config.id));
  disconnectSshConfig(config.id);
  connection.active = false;
  return { summary: tr("ai.summary.sshClosed", { target: formatAiSshTarget(connection) }), connection };
}

function aiToolReadSshOutput({ connection, max_chars: maxChars } = {}) {
  const config = getAiExposedSshConfig(connection);
  const session = getActiveSshSessionForConfig(config);
  const clipped = clipAiToolTailText(sanitizeAiTerminalOutput(session.output), maxChars);
  const target = formatAiSshConnection(config, session);
  return { summary: tr("ai.summary.sshOutput", { target: formatAiSshTarget(target), returned: clipped.returned_chars, total: clipped.text_chars, flags: clipped.truncated ? `; ${tr("ai.summary.partial")}` : "" }), connection: target, output_chars: clipped.text_chars, returned_chars: clipped.returned_chars, truncated: clipped.truncated, output: clipped.text };
}

async function aiToolAskUser({ question, options } = {}, signal, session = getActiveAiSession()) {
  throwIfAiAborted(signal);
  const normalizedQuestion = String(question || "").trim();
  if (!normalizedQuestion) throw new Error("question is required");
  const normalizedOptions = normalizeAiUserQuestionOptions(options);
  if (options != null && (!Array.isArray(options) || (options.length && !normalizedOptions.length))) {
    throw new Error("options must be an array of labeled choices");
  }
  const result = await showAiUserQuestion(session, normalizedQuestion, normalizedOptions, signal);
  if (result === null) {
    if (signal?.aborted) return { ok: false, interrupted: true, execution_state: "finished", question: normalizedQuestion, summary: `${tr("ai.toolInterrupted")}: ${normalizedQuestion}` };
    return { summary: `${tr("ai.askUser.cancelled")}: ${normalizedQuestion}`, question: normalizedQuestion, cancelled: true };
  }
  return {
    summary: tr("ai.askUser.answerSummary", { question: normalizedQuestion, answer: result.value + (result.selectedOption?.description ? ` (${result.selectedOption.description})` : "") }),
    question: normalizedQuestion,
    answer: result.value,
    selected_option: result.selectedOption,
    custom: !result.selectedOption,
  };
}

function normalizeAiUserQuestionOptions(options) {
  if (!Array.isArray(options)) return [];
  const seen = new Set();
  return options.map((option) => {
    const source = option && typeof option === "object" ? option : { label: option };
    const label = String(source.label || "").trim();
    if (!label || seen.has(label)) return null;
    seen.add(label);
    return { label, description: String(source.description || "").trim() };
  }).filter(Boolean).slice(0, 5);
}

async function aiToolSftpUploadFile({ connection, local_path: localPath, remote_path: remotePath, use_unsaved: useUnsaved = true } = {}) {
  const config = getAiExposedSshConfig(connection);
  return submitSftpUpload(config, { localPath, remotePath, useUnsaved });
}

async function aiToolSftpDownloadFile({ connection, remote_path: remotePath, local_path: localPath } = {}) {
  const config = getAiExposedSshConfig(connection);
  return submitSftpDownload(config, { localPath, remotePath });
}

function aiToolSftpListTasks({ status, task_id: taskId } = {}) {
  const normalizedStatus = String(status || "").trim().toLowerCase();
  const tasks = sftpTasks
    .filter((task) => (!taskId || task.id === taskId) && (!normalizedStatus || task.status === normalizedStatus))
    .map((task) => formatSftpTaskForTool(task));
  return { summary: tr("ai.summary.sftpTasks", { count: tasks.length, details: tasks.map((task) => task.summary).join("; ") || tr("ai.summary.none") }), tasks };
}

function aiToolSftpCancelTask({ task_id: taskId } = {}) {
  const task = sftpTasks.find((item) => item.id === String(taskId || ""));
  if (!task) throw new Error(`SFTP task not found: ${taskId}`);
  if (!canCancelSftpTask(task)) return { ...formatSftpTaskForTool(task, "ai.summary.sftpNotRunning"), cancelled: false };
  const cancelled = cancelSftpTask(task.id);
  return { ...formatSftpTaskForTool(task, cancelled ? "ai.summary.sftpCancelled" : "ai.summary.sftpNotCancelled"), cancelled };
}

function toggleLocalTask(id) {
  const ui = localTaskUi.value[id] ||= reactive({expanded: false, stopping: false, error: ''});
  ui.expanded = !ui.expanded;
}

async function stopLocalTask(task) {
  const ui = localTaskUi.value[task.id] ||= reactive({expanded: false, stopping: false, error: ''});
  if (ui.stopping || !localExecutor.state.reachable || isLocalTaskFinished(task) || ['submitting', 'cancelling'].includes(task.status)) return;
  ui.stopping = true;
  ui.error = '';
  try {
    const result = await localExecutor.cancel(task.id);
    if (!result.ok) ui.error = result.error || result.summary;
  }
  catch (error) { ui.error = error.message; }
  finally { ui.stopping = false; }
}

function openLocalDialog() {
  localDialog.connection = buildLocalConnectionDraft(localDialog);
  localDialog.visible = true;
  nextTick(() => localDialogElement.value?.focus());
}

function closeLocalDialog() {
  localDialog.visible = false;
  localDialog.connection = '';
  nextTick(() => localStatusButton.value?.focus());
}

function trapConnectionDialogFocus(event) {
  const elements = Array.from(event.currentTarget.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex="0"]')).filter((element) => element.getClientRects().length);
  const first = elements[0], last = elements[elements.length - 1];
  if (!first) return;
  if (event.shiftKey && (document.activeElement === first || document.activeElement === event.currentTarget)) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
}

async function copyLocalStartup() {
  if (localStartup.value.error || !localStartup.value.command) return;
  try { await navigator.clipboard.writeText(localStartup.value.command); localDialog.copied = true; }
  catch { localExecutor.state.error = tr('local.copyError'); }
}

async function connectLocalExecutor() {
  try {
    await localExecutor.connect(localDialog.connection);
    if (!localExecutor.state.connected) return;
    applyLocalExecutorSettings();
    localDialog.template = localExecutor.state.shell;
    localDialog.connection = '';
    // 连接后表单被替换，恢复弹窗焦点以继续使用 Esc 和 Tab。
    if (localDialog.visible && localExecutor.state.connected) { await nextTick(); localDialogElement.value?.focus(); }
  }
  catch (error) {
    if (error.code === 'EXECUTOR_PROTOCOL_UNSUPPORTED') localExecutor.state.error = tr('local.protocolUnsupported');
    // 其他连接错误由会话展示，不回显凭据。
  }
}

function applyLocalExecutorSettings() {
  const saved = settings.localExecutor;
  localDialog.listenAddress = saved.listenAddress;
  localDialog.port = saved.port;
  localDialog.token = saved.token;
  if (localExecutor.state.connected) {
    localExecutor.state.whitelistText = saved.whitelist.join('\n');
    localExecutor.state.autoApprove = saved.autoApprove;
    localExecutor.state.autoReview = saved.autoReview;
  }
}

function applyLocalWhitelistTemplate() {
  if (!localExecutor.state.connected || !localExecutor.state.reachable) return;
  // 系统预置模板只是填写白名单的快捷入口。
  localWhitelistText.value = COMMAND_WHITELIST_TEMPLATES[localDialog.template] || '';
}

async function authorizeAiCommand({getPolicy, action, confirmation, rejectedMessage}, session, signal) {
  const policy = getPolicy();
  const approvalReason = getCommandApprovalReason(policy);
  if (!approvalReason) return;
  const assertCurrentPolicy = () => {
    const current = getPolicy();
    if (current.autoReview !== policy.autoReview || current.autoApprove !== policy.autoApprove) throw new Error(tr('commandApproval.settingsChanged'));
  };
  let review;
  if (approvalReason === 'auto-review') {
    const model = settings.ai.reviewModel.trim();
    try {
      review = await reviewAiCommand({model, action, authorizations: session.commandAuthorizations,
        locale: getCurrentLocale(), request: aiClient.respond, signal});
    } catch (error) {
      throwIfAiAborted(signal);
      const key = {COMMAND_REVIEW_MODEL_REQUIRED: 'commandApproval.modelRequired', COMMAND_REVIEW_INVALID: 'commandApproval.invalidResult', COMMAND_REVIEW_TIMEOUT: 'commandApproval.timeout'}[error.code];
      review = {model, decision: 'needs_confirmation', reason: key ? tr(key) : tr('commandApproval.failed', {error: error.message || String(error)})};
    }
    throwIfAiAborted(signal);
    assertCurrentPolicy();
    if (review.decision === 'approve') return {method: 'ai', ...review};
  }
  const dialog = confirmation(approvalReason);
  dialog.commandAction = action;
  if (review) dialog.message += `\n\n${tr('commandApproval.reviewResult', {reason: review.reason})}`;
  const decision = await showAiInteraction(session, dialog, signal);
  throwIfAiAborted(signal);
  assertCurrentPolicy();
  const approval = {method: 'user', ...decision, ...(review ? {review} : {})};
  if (!decision?.approved) throw Object.assign(new Error(rejectedMessage), {commandApproval: approval});
  return approval;
}

async function aiToolExecuteLocalCommand(input, signal, session) {
  const args = normalizeLocalCommand({ ...input, shell: input.shell || localExecutor.state.shell });
  const version = localExecutor.generation;
  const info = localExecutor.state.info;
  if (!info || !localExecutor.state.reachable) throw new Error(tr("local.notConnected"));
  const dirtyHint = dirtyFiles.value.length ? tr("local.dirtyHint", { count: dirtyFiles.value.length }) : "";
  const action = {type: 'executor', target: {endpoint: localExecutor.state.url, platform: info.platform}, command: args.command,
    shell: args.shell, cwd: args.cwd || info.default_cwd, lifecycle: args.lifecycle,
    lifecycle_effect: args.lifecycle === 'session' ? 'Owned descendants may continue after root exit and AI interruption, until explicit cancellation, disconnect or executor shutdown.' : 'Root exit and AI interruption clean owned descendants.',
    claimed_purpose: args.reason, unsaved_files: dirtyFiles.value.map((file) => file.path)};
  let approval;
  try {
    approval = await authorizeAiCommand({
      getPolicy: () => ({autoApprove: localExecutor.state.autoApprove, autoReview: localExecutor.state.autoReview, whitelist: localExecutor.state.whitelistText,
        mainCommands: args.commands, highRisk: args.high_risk, hasUnsavedFiles: dirtyFiles.value.length > 0}),
      action, rejectedMessage: tr("local.rejected"),
      confirmation: (approvalReason) => ({
        mode: "confirm", title: tr("local.run"), tone: "danger",
        message: tr(approvalReason === 'high-risk' ? "local.confirmHighRiskCommand" : approvalReason === 'not-whitelisted' ? "local.confirmUnauthorizedCommand" : "local.approve", {
          command: args.command, commands: args.commands.join(", "), shell: args.shell, endpoint: action.target.endpoint, cwd: action.cwd, reason: args.reason, dirty: dirtyHint })
          + `\n\n${tr(`local.lifecycle.${args.lifecycle}`)}: ${tr(`local.lifecycleHint.${args.lifecycle}`)}`,
        confirmLabel: tr("local.run"), cancelLabel: tr("dialog.cancel"),
      }),
    }, session, signal);
    throwIfAiAborted(signal);
  } catch (error) {
    if (signal?.aborted) return { ...interruptedAiToolResult(false), endpoint: action.target.endpoint, command: args.command };
    throw error;
  }
  if (version !== localExecutor.generation) throw new Error(tr("local.connectionChanged"));
  return { ...await localExecutor.execute(args, { sessionId: session.id }, signal), command: args.command, commands: args.commands, high_risk: args.high_risk, reason: args.reason, approval };
}

async function aiToolExecuteSshCommand({ connection, command, commands, high_risk: highRisk, reason, wait_seconds: waitSeconds } = {}, signal, session = getActiveAiSession()) {
  const config = getAiExposedSshConfig(connection);
  const sshSession = getActiveSshSessionForConfig(config);
  const socket = sshSession.ws;
  const normalizedCommand = String(command || "").trim();
  const mainCommands = normalizeMainCommands(commands);
  const normalizedReason = String(reason || "").trim();
  const normalizedWaitSeconds = normalizeAiSshCommandWaitSeconds(waitSeconds);
  if (!normalizedCommand) throw new Error("command is required");
  if (!mainCommands.length) throw new Error(tr("ssh.error.commandListRequired"));
  if (typeof highRisk !== "boolean") throw new Error("high_risk is required");
  if (!normalizedReason) throw new Error(tr("ssh.error.commandReasonRequired"));
  let approval;
  try {
    approval = await authorizeAiSshCommand(config, sshSession, normalizedCommand, mainCommands, highRisk, normalizedReason, session, signal);
    throwIfAiAborted(signal);
  } catch (error) {
    if (signal?.aborted) return { ...interruptedAiToolResult(false), connection: formatAiSshConnection(config, sshSession), command: normalizedCommand };
    throw error;
  }
  if (getActiveSshSessionForConfig(config) !== sshSession || sshSession.ws !== socket) throw new Error(tr('commandApproval.connectionChanged'));
  const executedConnection = formatAiSshConnection(config, sshSession);
  const capture = { output: "" };
  sshSession.aiCommandCaptures.add(capture);
  try {
    sendSshCommand(sshSession, normalizedCommand);
    let interrupted = false;
    try {
      await delay(normalizedWaitSeconds * 1000, signal);
    } catch (error) {
      if (!signal?.aborted) throw error;
      interrupted = true;
    }
    // SSH 只有交互终端输入，没有本命令的终止确认；保留原主机和已捕获输出。
    const clipped = clipAiToolTailText(sanitizeAiTerminalOutput(capture.output));
    return { ok: !interrupted, interrupted, execution_state: "unknown", remote_may_be_running: true,
      summary: (interrupted ? tr("ssh.toolInterruptedCommand", { command: normalizedCommand, host: executedConnection.host })
        : tr("ssh.toolExecutedCommand", { command: normalizedCommand }))
        + `\n${tr("ai.summary.sshUnconfirmed", { target: formatAiSshTarget(executedConnection), returned: clipped.returned_chars, total: clipped.text_chars, flags: clipped.truncated ? `; ${tr("ai.summary.partial")}` : "" })}`,
      connection: executedConnection, command: normalizedCommand, commands: mainCommands, high_risk: highRisk, reason: normalizedReason,
      wait_seconds: normalizedWaitSeconds, output_chars: clipped.text_chars, returned_chars: clipped.returned_chars, truncated: clipped.truncated, output: clipped.text, approval };
  } finally {
    sshSession.aiCommandCaptures.delete(capture);
  }
}

function getAiExposedSshConfig(identifier) {
  const value = String(identifier || "").trim();
  const config = getAiExposedSshConfigs().find((connection) => connection.id === value || connection.name === value || connection.host === value);
  if (!config) throw new Error(tr("ssh.error.notExposed"));
  return config;
}

function getActiveSshSessionForConfig(config) {
  const session = sshSessions.get(config.id);
  if (!session?.connected) throw new Error(tr("ssh.disconnected"));
  return session;
}

function formatAiSshConnection(config, session) {
  const target = session?.connected ? session : config;
  return { id: config.id, name: session?.connected ? session.title : config.name, host: target.host, port: target.port || 22, username: target.username, active: Boolean(session?.connected), whitelist: config.whitelist || [], auto_approve: config.autoApprove === true, auto_review: config.autoReview === true };
}

function formatAiSshTarget(connection) {
  return `${connection.id} (${connection.name || connection.host}) ${connection.username}@${connection.host}:${connection.port}`;
}

async function authorizeAiSshCommand(config, sshSession, command, mainCommands, highRisk, reason, session, signal) {
  // 目标取自实际建立的 SSH 会话，不能把后来编辑的连接配置当作当前主机。
  const action = {type: 'ssh', target: {id: config.id, host: sshSession.host, port: sshSession.port, username: sshSession.username},
    command, shell: null, cwd: null, claimed_purpose: reason};
  return authorizeAiCommand({
    getPolicy: () => ({...getAiExposedSshConfig(config.id), mainCommands, highRisk}),
    action, rejectedMessage: tr("ssh.error.commandRejected"),
    confirmation: (approvalReason) => ({
      mode: "confirm", title: tr("ssh.run"),
      message: tr(approvalReason === 'auto-review' ? "ssh.confirmReviewedCommand" : approvalReason === 'high-risk' ? "ssh.confirmHighRiskCommand" : "ssh.confirmUnauthorizedCommand", {
        name: sshSession.title || sshSession.host, command, commands: mainCommands.join(", "), reason })
        + `\n\n${tr('commandApproval.actualTarget', {host: sshSession.host, port: sshSession.port, username: sshSession.username})}`,
      confirmLabel: tr("ssh.run"), cancelLabel: tr("dialog.cancel"), tone: "danger",
    }),
  }, session, signal);
}

function normalizeAiSshCommandWaitSeconds(value) {
  if (value === undefined || value === null || value === "") return SSH_COMMAND_DEFAULT_WAIT_SECONDS;
  const seconds = Number(value);
  if (!Number.isSafeInteger(seconds) || seconds <= 0) throw new Error("wait_seconds must be a positive integer");
  return seconds;
}

function delay(ms, signal) {
  if (!signal) return new Promise((resolve) => window.setTimeout(resolve, ms));
  throwIfAiAborted(signal);
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    const abort = () => {
      window.clearTimeout(timer);
      reject(createAiAbortError());
    };
    signal.addEventListener("abort", abort, { once: true });
  });
}

function aiToolGetCurrentFile() {
  const file = activeFile.value;
  if (!file) return { summary: tr("ai.summary.noActiveFile") };
  const selection = editor.value?.getSelection();
  const selectedText = selection && isTextFileState(file) ? file.model.getValueInRange(selection) : "";
  const clipped = clipAiToolText(selectedText);
  const position = isTextFileState(file) ? editor.value?.getPosition() : null;
  return { summary: tr("ai.summary.currentFile", { path: file.path, cursor: position ? `; ${tr("ai.summary.cursor", { line: position.lineNumber, column: position.column })}` : "", returned: clipped.returned_chars, total: clipped.text_chars, flags: formatAiFileSummaryFlags({ ...file, truncated: clipped.truncated }) }), path: file.path, language: file.language, file_type: file.fileType, dirty: file.dirty, deleted: Boolean(file.deleted), position, selection_chars: clipped.text_chars, returned_chars: clipped.returned_chars, truncated: clipped.truncated, selection: clipped.text };
}

async function aiToolReplaceInFile({ path, old_text: oldText, new_text: newText }, session = getActiveAiSession()) {
  if (!oldText) throw new Error("old_text is required");
  const file = await ensureFileState(path, { closed: true });
  if (file.deleted) throw new Error(`File is marked for deletion: ${file.path}`);
  const content = file.model.getValue();
  const index = content.indexOf(oldText);
  if (index === -1) throw new Error(`Text not found in ${file.path}`);
  await replaceTextFileContent(file, `${content.slice(0, index)}${newText}${content.slice(index + oldText.length)}`);
  markAiTouchedFile(file, session);
  updateDirtyState(file);
  setStatus(tr("status.aiChangedFile", { path: file.path }), tr("status.unsaved"));
  return { summary: tr("ai.summary.fileChanged", { path: file.path, state: tr(file.dirty ? "status.unsaved" : "ai.summary.noUnsaved") }), path: file.path, dirty: file.dirty };
}

async function aiToolReplaceInFiles({ edits } = {}, session = getActiveAiSession()) {
  if (!Array.isArray(edits)) throw new Error("edits must be an array");
  if (!edits.length || edits.length > AI_TOOL_MAX_EDITS) {
    return { ok: false, summary: tr("ai.summary.batchSizeRejected", { count: edits.length, limit: AI_TOOL_MAX_EDITS }), requested: edits.length, limit: AI_TOOL_MAX_EDITS, applied: 0, results: [] };
  }
  const results = [];
  for (const [index, edit] of edits.entries()) {
    const editNumber = index + 1;
    try {
      results.push({ index, edit_number: editNumber, ok: true, ...(await aiToolReplaceInFile(edit, session)) });
    } catch (error) {
      results.push({
        index,
        edit_number: editNumber,
        ok: false,
        path: edit?.path || null,
        error: error.message || String(error),
      });
    }
  }
  const applied = results.filter((result) => result.ok).length;
  const failed = results.length - applied;
  const failedEditNumbers = results.filter((result) => !result.ok).map((result) => result.edit_number);
  return { summary: tr("ai.summary.editedFiles", { applied, total: results.length, details: results.map((result) => tr(result.ok ? "ai.summary.editApplied" : "ai.summary.editFailed", { number: result.edit_number, path: result.path ?? tr("ai.summary.missingPath"), state: tr(result.dirty ? "status.unsaved" : "ai.summary.noUnsaved"), error: result.error })).join("; ") }), applied, failed, failed_edit_numbers: failedEditNumbers, results };
}

async function aiToolWriteFile({ path, content }, session = getActiveAiSession()) {
  const file = await ensureFileState(path, { closed: true, create: true });
  const created = Boolean(file.isNew);
  markAiTouchedFile(file, session);
  if (created) file.aiCreated = true;
  file.deleted = false;
  await replaceTextFileContent(file, String(content ?? ""));
  setStatus(tr("status.aiChangedFile", { path: file.path }), tr("status.unsaved"));
  return { summary: tr(created ? "ai.summary.fileCreated" : "ai.summary.fileChanged", { path: file.path, state: tr(file.dirty ? "status.unsaved" : "ai.summary.noUnsaved") }), path: file.path, dirty: file.dirty, created };
}

async function aiToolDeleteFile(path, session = getActiveAiSession()) {
  const normalized = normalizeWorkspacePath(path);
  const wasUnsavedNew = Boolean(openFiles.get(normalized)?.isNew && !openFiles.get(normalized)?.persisted);
  const deletedFile = await markFileDeleted(normalized, { closed: true });
  if (wasUnsavedNew) {
    setStatus(tr("status.deleted", { path: normalized }), tr("status.unsaved"));
    return { summary: tr("ai.summary.fileRemoved", { path: normalized }), path: normalized, deleted: true, pending: false };
  }
  markAiTouchedFile(deletedFile, session);
  return { summary: tr("ai.summary.filePendingDelete", { path: deletedFile.path }), path: deletedFile.path, deleted: true, pending: true, dirty: deletedFile.dirty };
}

async function aiToolOpenFile(path) {
  const file = await ensureAnyFileState(path, { closed: false });
  file.closed = false;
  activateFile(file.path);
  return { summary: tr("ai.summary.fileOpened", { path: file.path }), path: file.path };
}

async function aiToolShowDiff(path) {
  const file = await ensureAnyFileState(path, { closed: true });
  activateDiff(file.path);
  return { summary: tr("ai.summary.fileDiff", { path: file.path }), path: file.path, file_type: file.fileType, dirty: file.dirty };
}

async function markFileDeleted(path, options = {}, workspace = captureWorkspace()) {
  if (!isCurrentWorkspace(workspace)) throw new Error("Workspace session changed");
  const file = await ensureAnyFileState(path, { closed: options.closed ?? true, workspace });
  if (!isCurrentWorkspace(workspace)) throw new Error("Workspace session changed");
  await awaitLatestStage(file).catch(() => {});
  if (!isCurrentWorkspace(workspace)) throw new Error("Workspace session changed");
  if (file.isNew && !file.persisted) {
    workspace.session.revert(file.path);
    removeFileState(file.path, { removed: true });
    return file;
  }
  file.deleted = true;
  try {
    await queueFileStage(file, (session) => session.stageDelete(file.path), workspace);
  } catch (error) {
    if (isCurrentWorkspace(workspace)) {
      file.deleted = false;
      updateDirtyState(file);
    }
    throw error;
  }
  if (!isCurrentWorkspace(workspace)) return file;
  file.isNew = false;
  file.closed = options.closed ?? file.closed;
  if (isTextFileState(file)) {
    file.suppressStage = true;
    file.model.setValue("");
    file.suppressStage = false;
  }
  else refreshReadonlyPreviewModel(file);
  file.dirty = true;
  openFiles.set(file.path, file);
  notifyPreviewFileChanged(file.path);
  touchDirtyState();
  if (activePath.value === file.path && !activeDiffPath.value) activateDiff(file.path);
  setStatus(tr("status.pendingDelete", { path: file.path }), tr("status.unsaved"));
  return file;
}

async function createFileOnDisk(path, workspace = captureWorkspace()) {
  const normalized = normalizeWorkspacePath(path);
  if (!isCurrentWorkspace(workspace)) throw new Error("Workspace session changed");
  if (isExternalWritePath(normalized, workspace.generation)) throw new Error(`File operation is already in progress: ${normalized}`);
  await workspace.session.fileSystem.writeText(normalized, "", {
    expectedVersion: null,
    createParents: true,
    mimeType: getMimeType(normalized, "text/plain;charset=utf-8"),
  });
}

function getOpenFilesUnderPath(path) {
  return Array.from(openFiles.values()).filter((file) => file.path === path || file.path.startsWith(`${path}/`));
}

function closeOpenFilesUnderPath(path) {
  getOpenFilesUnderPath(path).forEach((file) => {
    fileSession.value?.revert(file.path);
    closePreview(file.path);
    disposeFileModels(file, { force: true });
    openFiles.delete(file.path);
  });
  if (activePath.value === path || activePath.value.startsWith(`${path}/`)) {
    activateLastOpenFile(path);
  }
}

function disposeFileModels(file, { force = false } = {}) {
  if (file.objectUrl) {
    URL.revokeObjectURL(file.objectUrl);
    file.objectUrl = "";
  }
  const currentDiffModel = diffEditor.value?.getModel?.();
  if (currentDiffModel && (currentDiffModel.original === file.originalModel || currentDiffModel.modified === file.model)) {
    diffEditor.value.setModel(null);
  }
  if (editor.value?.getModel?.() === file.model) editor.value.setModel(null);
  file.modelContentDisposable?.dispose();
  if (force || !workspaceModelPaths.has(file.path)) {
    file.model?.dispose();
    workspaceModelPaths.delete(file.path);
  }
  file.originalModel?.dispose();
}

function countTreeNodes(nodes) {
  return nodes.reduce((total, node) => total + 1 + countTreeNodes(node.children || []), 0);
}

function getLanguageId(fileName) {
  const name = String(fileName || "").split(/[\\/]/).pop().toLowerCase();
  const extension = FileUtils.getFileExtension(name);
  const index = getMonacoLanguageIndex();
  return index.byFileName.get(name) || index.byExtension.get(extension) || "plaintext";
}

function getLanguageLabel(languageId) {
  const language = languageOptions.find((item) => item.id === languageId);
  return language?.labelKey ? tr(language.labelKey) : language?.label || languageId;
}

function getMonacoLanguageId(languageId) {
  if (getMonacoLanguageIndex().ids.has(languageId)) return languageId;
  return "plaintext";
}

function getMonacoLanguageIndex() {
  if (monacoLanguageIndex) return monacoLanguageIndex;
  if (!monaco?.languages?.getLanguages) return { byExtension: new Map(), byFileName: new Map(), ids: new Set() };
  const byExtension = new Map();
  const byFileName = new Map();
  const ids = new Set();
  monaco?.languages?.getLanguages?.().forEach((language) => {
    ids.add(language.id);
    (language.extensions || []).forEach((extension) => byExtension.set(extension.replace(/^\./, "").toLowerCase(), language.id));
    (language.filenames || []).forEach((fileName) => byFileName.set(fileName.toLowerCase(), language.id));
  });
  monacoLanguageIndex = { byExtension, byFileName, ids };
  return monacoLanguageIndex;
}

function getTreeIconClass(node, collapsed = false) {
  if (node.kind === "directory") return collapsed ? "folder-icon codicon-folder" : "folder-icon codicon-folder-opened";
  const language = getLanguageId(node.name);
  const icons = { bat: "file-terminal codicon-terminal-cmd", c: "file-js codicon-file-code", cpp: "file-js codicon-file-code", csharp: "file-js codicon-symbol-class", css: "file-css codicon-symbol-color", dockerfile: "file-terminal codicon-package", go: "file-go codicon-symbol-method", graphql: "file-json codicon-graph", html: "file-html codicon-code", ini: "file-json codicon-settings", java: "file-js codicon-symbol-class", javascript: "file-js codicon-symbol-method", json: "file-json codicon-json", markdown: "file-md codicon-markdown", php: "file-js codicon-file-code", powershell: "file-terminal codicon-terminal-powershell", python: "file-py codicon-file-code", ruby: "file-rust codicon-ruby", rust: "file-rust codicon-symbol-namespace", scss: "file-scss codicon-symbol-color", shell: "file-terminal codicon-terminal-bash", sql: "file-db codicon-database", typescript: "file-ts codicon-symbol-method", xml: "file-html codicon-code", yaml: "file-yaml codicon-symbol-key" };
  return icons[language] || "codicon-file";
}
</script>

<style>
.code-editor-view.app-shell {
  color-scheme: dark;
  --activity: #181818;
  --button: #333333;
  --button-hover: #3c3c3c;
  --button-hover-border: #555555;
  --panel: #252526;
  --panel-soft: #2d2d30;
  --editor: #1e1e1e;
  --tab: #2d2d2d;
  --tab-active: #1e1e1e;
  --border: #3c3c3c;
  --text: #cccccc;
  --muted: #8f8f8f;
  --accent: #007acc;
  --accent-strong: #3794ff;
  --status: #007acc;
  --status-text: #ffffff;
  --status-control-bg: rgb(255 255 255 / 14%);
  --status-control-hover: rgb(255 255 255 / 24%);
  --status-control-border: rgb(255 255 255 / 35%);
  --input: #1f1f1f;
  --context-hover: #094771;
  --shadow: rgb(0 0 0 / 40%);
  --folder-icon: #dcb67a;
  --file-icon: #c5c5c5;
  --preview-pane-size: min(var(--preview-pane-width, 480px), calc(100% - 160px));
  --scrollbar-size: 10px;
  --scrollbar-track: #1e1e1e;
  --scrollbar-thumb: #4a4a4a;
  --scrollbar-thumb-hover: #6a6a6a;
  --scrollbar-thumb-active: var(--accent);
  --scrollbar-radius: 999px;
  display: grid;
  grid-template-columns: 48px minmax(0, var(--side-panel-width, 300px)) minmax(0, 1fr);
  width: 100vw;
  height: 100vh;
  height: 100dvh;
  overflow: hidden;
  background: var(--editor);
  color: var(--text);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}

.code-editor-view.theme-vs {
  color-scheme: light;
  --activity: #f3f3f3;
  --button: #f6f6f6;
  --button-hover: #e8e8e8;
  --button-hover-border: #c8c8c8;
  --panel: #f8f8f8;
  --panel-soft: #ffffff;
  --editor: #ffffff;
  --tab: #ececec;
  --tab-active: #ffffff;
  --border: #d0d0d0;
  --text: #1f1f1f;
  --muted: #616161;
  --accent: #006ab1;
  --accent-strong: #006ab1;
  --status: #007acc;
  --status-text: #ffffff;
  --status-control-bg: rgb(255 255 255 / 16%);
  --status-control-hover: rgb(255 255 255 / 26%);
  --status-control-border: rgb(255 255 255 / 38%);
  --input: #ffffff;
  --context-hover: #dbeeff;
  --shadow: rgb(0 0 0 / 18%);
  --folder-icon: #c18401;
  --file-icon: #424242;
  --scrollbar-track: #f3f3f3;
  --scrollbar-thumb: #c8c8c8;
  --scrollbar-thumb-hover: #9f9f9f;
  --scrollbar-thumb-active: var(--accent);
}

.code-editor-view.theme-hc-black {
  color-scheme: dark;
  --activity: #000000;
  --button: #000000;
  --button-hover: #1a1a1a;
  --button-hover-border: #ffffff;
  --panel: #000000;
  --panel-soft: #050505;
  --editor: #000000;
  --tab: #000000;
  --tab-active: #000000;
  --border: #6fc3df;
  --text: #ffffff;
  --muted: #d7d7d7;
  --accent: #ffff00;
  --accent-strong: #ffff00;
  --status: #000000;
  --status-text: #ffffff;
  --status-control-bg: #000000;
  --status-control-hover: #1a1a1a;
  --status-control-border: #ffff00;
  --input: #000000;
  --context-hover: #1f4f99;
  --shadow: rgb(255 255 255 / 24%);
  --folder-icon: #ffff00;
  --file-icon: #ffffff;
  --scrollbar-track: #000000;
  --scrollbar-thumb: #6fc3df;
  --scrollbar-thumb-hover: #ffff00;
  --scrollbar-thumb-active: #ffff00;
}

.code-editor-view *,
.code-editor-view *::before,
.code-editor-view *::after { box-sizing: border-box; }
.code-editor-view,
.code-editor-view * { scrollbar-width: thin; scrollbar-color: var(--scrollbar-thumb) var(--scrollbar-track); }
.code-editor-view::-webkit-scrollbar,
.code-editor-view *::-webkit-scrollbar { width: var(--scrollbar-size); height: var(--scrollbar-size); }
.code-editor-view::-webkit-scrollbar-track,
.code-editor-view *::-webkit-scrollbar-track { background: var(--scrollbar-track); }
.code-editor-view::-webkit-scrollbar-thumb,
.code-editor-view *::-webkit-scrollbar-thumb { min-height: 36px; border: 2px solid var(--scrollbar-track); border-radius: var(--scrollbar-radius); background-color: var(--scrollbar-thumb); }
.code-editor-view::-webkit-scrollbar-thumb:hover,
.code-editor-view *::-webkit-scrollbar-thumb:hover { background-color: var(--scrollbar-thumb-hover); }
.code-editor-view::-webkit-scrollbar-thumb:active,
.code-editor-view *::-webkit-scrollbar-thumb:active { background-color: var(--scrollbar-thumb-active); }
.code-editor-view::-webkit-scrollbar-corner,
.code-editor-view *::-webkit-scrollbar-corner { background: transparent; }
.code-editor-view button,
.code-editor-view input,
.code-editor-view select,
.code-editor-view textarea { font: inherit; }
.code-editor-view button { border: 1px solid var(--border); border-radius: 4px; background: var(--button); color: var(--text); cursor: pointer; }
.code-editor-view button:hover:not(:disabled) { background: var(--button-hover); border-color: var(--button-hover-border); }
.code-editor-view button:disabled { cursor: not-allowed; opacity: 0.45; }
.code-editor-view.app-shell.side-panel-hidden { grid-template-columns: 48px 0 minmax(0, 1fr); }
.code-editor-view.app-shell.resizing { cursor: col-resize; user-select: none; }
.code-editor-view .activity-bar { display: flex; flex-direction: column; align-items: stretch; gap: 6px; padding: 8px 0; background: var(--activity); border-right: 1px solid var(--border); }
.code-editor-view .activity-button { width: 48px; height: 48px; border: 0; border-left: 2px solid transparent; border-radius: 0; background: transparent; color: var(--muted); }
.code-editor-view .activity-button.active { border-left-color: var(--accent-strong); color: var(--text); }
.code-editor-view .activity-button span { font-size: 22px; }
.code-editor-view .side-panel { position: relative; min-width: 0; overflow: hidden; background: var(--panel); border-right: 1px solid var(--border); }
.code-editor-view.side-panel-hidden .side-panel { border-right: 0; }
.code-editor-view .side-panel-resizer { position: absolute; top: 0; right: 0; z-index: 5; width: 6px; height: 100%; background: transparent; cursor: col-resize; }
.code-editor-view .side-panel-resizer:hover,
.code-editor-view.app-shell.resizing .side-panel-resizer { background: var(--accent); opacity: 0.35; }
.code-editor-view.side-panel-hidden .side-panel-resizer { display: none; }
.code-editor-view .panel-view { display: flex; height: 100%; min-height: 0; flex-direction: column; }
.code-editor-view .panel-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 16px 14px 10px; }
.code-editor-view .panel-title { min-width: 0; }
.code-editor-view .panel-header h1 { margin: 0; font-size: 14px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; }
.code-editor-view .eyebrow { margin: 0 0 3px; color: var(--muted); font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; }
.code-editor-view .panel-workspace-name { display: block; overflow: hidden; margin-top: 4px; color: var(--muted); font-size: 12px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .icon-button { width: 28px; height: 28px; padding: 0; }
.code-editor-view .small-button { padding: 5px 8px; font-size: 12px; }
.code-editor-view .ai-panel-view { position: relative; }
.code-editor-view .ai-panel-header { flex-wrap: wrap; align-items: start; }
.code-editor-view .ai-panel-header > div:first-child { min-width: 0; flex: 1 1 78px; }
.code-editor-view .ai-header-actions { display: flex; align-items: center; gap: 6px; min-width: 0; max-width: 100%; }
.code-editor-view .ai-header-actions button { flex: 0 1 auto; min-width: 0; }
.code-editor-view .ai-context-length { display: block; margin-top: 4px; color: var(--muted); font-size: 11px; line-height: 1.35; overflow-wrap: anywhere; }
.code-editor-view .panel-actions { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; padding: 0 12px 12px; }
.code-editor-view .panel-actions button,
.code-editor-view .empty-state button { padding: 7px 10px; }
.code-editor-view .panel-actions button { min-width: 0; padding-inline: 3px; overflow: hidden; font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .panel-actions button.danger { color: #ffb3b3; }
.code-editor-view .folder-picker { display: inline-flex; min-width: 0; }
.code-editor-view .folder-picker > button:first-child { flex: 1; border-top-right-radius: 0; border-bottom-right-radius: 0; }
.code-editor-view .folder-picker .folder-history-toggle { display: grid; place-items: center; padding-inline: 3px; border-left: 0; border-top-left-radius: 0; border-bottom-left-radius: 0; }
.code-editor-view .folder-history-toggle .codicon { font-size: 12px; }
.code-editor-view .workspace-card { display: grid; gap: 3px; margin: 0 12px 8px; padding: 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--panel-soft); }
.code-editor-view .workspace-name { overflow: hidden; font-size: 13px; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .workspace-card small { color: var(--muted); }
.code-editor-view .file-tree { flex: 1; min-height: 0; overflow: auto; padding: 4px 0 16px; }
.code-editor-view .tree-list { margin: 0; padding: 0; list-style: none; }
.code-editor-view .tree-row { display: flex; align-items: center; gap: 6px; width: 100%; min-height: 24px; padding: 3px 8px; border: 0; border-radius: 0; background: transparent; color: var(--text); text-align: left; }
.code-editor-view .tree-row:hover,
.code-editor-view .tree-row.active { background: var(--button-hover); }
.code-editor-view .tree-row .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .tree-dirty { margin-left: auto; color: var(--accent-strong); font-size: 16px; line-height: 1; }
.code-editor-view .tree-row .chevron { width: 12px; color: var(--muted); text-align: center; }
.code-editor-view .tree-row .icon { width: 16px; color: var(--file-icon); font-size: 16px; text-align: center; }
.code-editor-view .tree-row .folder-icon { color: var(--folder-icon); }
.code-editor-view .file-js,
.code-editor-view .file-ts { color: #f7df1e !important; }
.code-editor-view .file-html { color: #e37933 !important; }
.code-editor-view .file-css,
.code-editor-view .file-scss { color: #42a5f5 !important; }
.code-editor-view .file-json,
.code-editor-view .file-yaml { color: #f1c40f !important; }
.code-editor-view .file-md { color: #8ab4f8 !important; }
.code-editor-view .file-py { color: #4b8bbe !important; }
.code-editor-view .file-go { color: #00add8 !important; }
.code-editor-view .file-rust { color: #ce6f2d !important; }
.code-editor-view .file-db { color: #b48ead !important; }
.code-editor-view .file-terminal { color: #89d185 !important; }
.code-editor-view .context-menu { position: fixed; z-index: 20; display: grid; min-width: 190px; padding: 4px; border: 1px solid var(--border); border-radius: 6px; background: var(--panel); box-shadow: 0 12px 32px var(--shadow); }
.code-editor-view .context-menu button { width: 100%; padding: 7px 10px; border: 0; border-radius: 4px; background: transparent; color: var(--text); text-align: left; }
.code-editor-view .context-menu button:hover:not(:disabled) { background: var(--context-hover); border-color: transparent; }
.code-editor-view .recent-folder-menu { max-width: min(300px, 90vw); min-width: min(190px, 90vw); max-height: min(280px, 45vh); overflow: auto; }
.code-editor-view .recent-folder-menu small { padding: 6px; color: var(--muted); }
.code-editor-view .recent-folder-row { display: flex; align-items: stretch; }
.code-editor-view .recent-folder-name { flex: 1; min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.code-editor-view .recent-folder-row .recent-folder-remove { display: grid; place-items: center; width: auto; padding: 5px 8px; color: var(--muted); }
.code-editor-view .context-menu button.danger { color: #ffb3b3; }
.code-editor-view .context-separator { height: 1px; margin: 4px 6px; background: var(--border); }
.code-editor-view .settings-list { display: grid; gap: 12px; padding: 0 14px 18px; overflow: auto; }
.code-editor-view .search-form { display: grid; gap: 6px; padding: 0 12px 12px; }
.code-editor-view .search-row { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 6px; }
.code-editor-view .replace-row { grid-template-columns: minmax(0, 1fr) auto; }
.code-editor-view .search-form input { min-width: 0; border: 1px solid var(--border); border-radius: 4px; background: var(--input); color: var(--text); padding: 7px 8px; }
.code-editor-view .search-form input:focus { border-color: var(--accent-strong); outline: none; }
.code-editor-view .search-form button { padding: 7px 10px; }
.code-editor-view .search-form .search-option { min-width: 34px; padding: 7px 8px; color: var(--muted); font-weight: 700; }
.code-editor-view .search-form .search-option.active { border-color: var(--accent-strong); background: var(--context-hover); color: var(--text); }
.code-editor-view .search-results { min-height: 0; overflow: auto; padding: 0 0 16px; }
.code-editor-view .search-result-file { display: grid; gap: 1px; }
.code-editor-view .search-result-file-header { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 7px; width: 100%; min-height: 30px; padding: 5px 12px; border: 0; border-radius: 0; background: transparent; color: var(--text); text-align: left; }
.code-editor-view .search-result-file-header:hover { background: var(--button-hover); }
.code-editor-view .search-result-file-header span:not(.codicon) { overflow: hidden; font-size: 12px; font-weight: 600; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .search-result-file-header small { color: var(--muted); font-size: 11px; }
.code-editor-view .search-result-match { display: grid; grid-template-columns: 34px minmax(0, 1fr); gap: 6px; width: 100%; min-height: 26px; padding: 4px 12px 4px 34px; border: 0; border-radius: 0; background: transparent; color: var(--text); text-align: left; }
.code-editor-view .search-result-match:hover { background: var(--button-hover); }
.code-editor-view .search-result-match small { color: var(--muted); font-size: 11px; text-align: right; }
.code-editor-view .search-result-line { overflow: hidden; font-family: Consolas, 'Courier New', monospace; font-size: 12px; text-overflow: ellipsis; white-space: pre; }
.code-editor-view .search-result-line mark { border-radius: 2px; background: #f6d365; color: #1f1f1f; }
.code-editor-view .change-count { min-width: 24px; padding: 2px 7px; border: 1px solid var(--border); border-radius: 999px; color: var(--muted); text-align: center; }
.code-editor-view .changes-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 0 12px 10px; color: var(--muted); font-size: 12px; }
.code-editor-view .changes-toolbar button { padding: 5px 8px; font-size: 12px; }
.code-editor-view .changes-toolbar > span { margin-left: auto; }
.code-editor-view .change-select-all { display: flex; align-items: center; min-width: 0; gap: 6px; color: var(--text); }
.code-editor-view .change-select-all input,
.code-editor-view .change-row input[type="checkbox"] { flex: 0 0 auto; width: 14px; height: 14px; accent-color: var(--accent); }
.code-editor-view .changes-list { display: grid; align-content: start; gap: 2px; min-height: 0; overflow: auto; padding: 0 0 16px; }
.code-editor-view .change-row { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 38px; padding: 6px 12px; border: 0; border-radius: 0; background: transparent; color: var(--text); cursor: pointer; text-align: left; }
.code-editor-view .change-row:hover,
.code-editor-view .change-row.active { background: var(--button-hover); }
.code-editor-view .change-row:focus-visible { outline: 1px solid var(--accent-strong); outline-offset: -1px; }
.code-editor-view .change-row .codicon { color: var(--accent-strong); }
.code-editor-view .change-main { display: grid; min-width: 0; gap: 2px; }
.code-editor-view .change-main strong,
.code-editor-view .change-main small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .change-main strong { font-size: 13px; font-weight: 600; }
.code-editor-view .change-main small { color: var(--muted); font-size: 11px; }
.code-editor-view .ssh-list { display: grid; flex: 1 1 auto; align-content: start; gap: 8px; min-height: 0; overflow: auto; padding: 0 12px 16px; }
.code-editor-view .ssh-disabled-card strong { font-size: 13px; }
.code-editor-view .ssh-card { display: grid; gap: 8px; padding: 10px; border: 1px solid var(--border); border-radius: 7px; background: var(--panel-soft); }
.code-editor-view .ssh-card.active { border-color: var(--accent-strong); }
.code-editor-view .ssh-card-main { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 8px; }
.code-editor-view .ssh-card-main > .codicon { color: var(--accent-strong); font-size: 17px; }
.code-editor-view .ssh-card-main div { display: grid; min-width: 0; gap: 2px; }
.code-editor-view .ssh-card-main strong,
.code-editor-view .ssh-card-main small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .ssh-card-main strong { font-size: 13px; }
.code-editor-view .ssh-card-main small,
.code-editor-view .ssh-card-meta { color: var(--muted); font-size: 11px; }
.code-editor-view .ssh-card-meta { display: flex; flex-wrap: wrap; gap: 8px; }
.code-editor-view .ssh-card-actions { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.code-editor-view .ssh-card-actions button { padding: 5px 7px; font-size: 12px; }
.code-editor-view .ssh-card-actions .danger { color: #ffb3b3; }
.code-editor-view .sftp-task-panel { display: grid; flex: 0 0 auto; gap: 6px; padding: 0 12px 12px; }
.code-editor-view .sftp-task-toggle { display: flex; align-items: center; justify-content: space-between; width: 100%; padding: 7px 9px; background: var(--panel-soft); color: var(--text); font-size: 12px; }
.code-editor-view .sftp-task-list { display: grid; max-height: min(360px, 40vh); overflow: auto; gap: 8px; padding-right: 2px; }
.code-editor-view .sftp-task-card { display: grid; gap: 6px; padding: 9px; border: 1px solid var(--border); border-radius: 7px; background: var(--panel-soft); }
.code-editor-view .sftp-task-main { display: grid; min-width: 0; gap: 2px; }
.code-editor-view .sftp-task-main strong { font-size: 12px; }
.code-editor-view .sftp-task-main small { overflow: hidden; color: var(--muted); font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .sftp-task-meta { display: flex; justify-content: space-between; gap: 8px; color: var(--muted); font-size: 11px; }
.code-editor-view .sftp-task-card progress { width: 100%; height: 8px; accent-color: var(--accent); }
.code-editor-view .sftp-task-error { margin: 0; color: #ffb3b3; font-size: 11px; line-height: 1.35; overflow-wrap: anywhere; }
.code-editor-view .sftp-task-completed { border-color: color-mix(in srgb, var(--accent-strong) 45%, var(--border)); }
.code-editor-view .ai-session-toolbar { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto auto; align-items: center; gap: 6px; margin: 0 12px 10px; padding: 9px 8px 9px 10px; border: 1px solid var(--border); border-radius: 7px; background: var(--panel-soft); }
.code-editor-view .ai-session-identity { display: grid; min-width: 0; gap: 4px; }
.code-editor-view .ai-session-title-button { width: 100%; min-width: 0; overflow: hidden; padding: 0; border: 0; background: transparent; color: var(--text); font-size: 13px; font-weight: 700; text-align: left; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .ai-session-title-button:hover:not(:disabled) { border-color: transparent; background: transparent; color: var(--accent-strong); }
.code-editor-view .ai-session-title-input { width: 100%; min-width: 0; border: 1px solid var(--accent-strong); border-radius: 4px; outline: none; background: var(--input); color: var(--text); padding: 4px 6px; font-size: 13px; font-weight: 700; }
.code-editor-view .ai-session-meta { display: flex; align-items: center; min-width: 0; gap: 7px; overflow: hidden; color: var(--muted); font-size: 10px; white-space: nowrap; }
.code-editor-view .ai-session-meta > span { overflow: hidden; text-overflow: ellipsis; }
.code-editor-view .ai-session-save-status { display: inline-flex; flex: 0 0 auto; align-items: center; gap: 4px; }
.code-editor-view .ai-session-status-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--muted); }
.code-editor-view .ai-session-save-status.saved .ai-session-status-dot { background: var(--accent-strong); box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent-strong) 20%, transparent); }
.code-editor-view .ai-session-toolbar > .icon-button { border-color: transparent; background: transparent; color: var(--muted); }
.code-editor-view .ai-session-toolbar > .icon-button:hover:not(:disabled),
.code-editor-view .ai-session-toolbar > .icon-button.active { border-color: var(--border); background: var(--button-hover); color: var(--text); }
.code-editor-view .ai-session-menu { position: absolute; top: calc(100% + 5px); right: 0; z-index: 12; display: grid; width: min(260px, calc(100vw - 76px)); padding: 5px; border: 1px solid var(--border); border-radius: 7px; background: var(--panel); box-shadow: 0 12px 32px var(--shadow); }
.code-editor-view .ai-session-menu > button { width: 100%; padding: 7px 9px; border: 0; background: transparent; text-align: left; }
.code-editor-view .ai-session-menu > button:hover:not(:disabled) { border-color: transparent; background: var(--context-hover); }
.code-editor-view .ai-session-menu > button.danger { color: #ffb3b3; }
.code-editor-view .ai-session-menu-save { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 8px; padding: 7px 9px; cursor: pointer; }
.code-editor-view .ai-session-menu-save input { margin: 0; accent-color: var(--accent); }
.code-editor-view .ai-session-menu-save span { display: grid; min-width: 0; gap: 2px; }
.code-editor-view .ai-session-menu-save strong { font-size: 12px; }
.code-editor-view .ai-session-menu-save small { color: var(--muted); font-size: 10px; line-height: 1.35; }
.code-editor-view .ai-history-drawer { position: absolute; z-index: 15; inset: 0; display: grid; grid-template-rows: auto auto minmax(0, 1fr); min-width: 0; background: var(--panel); box-shadow: 8px 0 24px var(--shadow); }
.code-editor-view .ai-history-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 16px 14px 10px; border-bottom: 1px solid var(--border); }
.code-editor-view .ai-history-header h2 { margin: 0; font-size: 14px; letter-spacing: 0.04em; text-transform: uppercase; }
.code-editor-view .ai-history-search { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 7px; margin: 10px 12px; padding: 0 8px; border: 1px solid var(--border); border-radius: 5px; background: var(--input); color: var(--muted); }
.code-editor-view .ai-history-search:focus-within { border-color: var(--accent-strong); }
.code-editor-view .ai-history-search input { width: 100%; min-width: 0; padding: 7px 0; border: 0; outline: none; background: transparent; color: var(--text); }
.code-editor-view .ai-history-list { min-height: 0; overflow: auto; padding: 0 0 16px; }
.code-editor-view .ai-history-group { display: grid; gap: 2px; }
.code-editor-view .ai-history-group h3 { margin: 10px 12px 4px; color: var(--muted); font-size: 10px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; }
.code-editor-view .ai-history-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; min-width: 0; }
.code-editor-view .ai-history-item:hover,
.code-editor-view .ai-history-item.active { background: var(--button-hover); }
.code-editor-view .ai-history-item-main { display: grid; min-width: 0; gap: 3px; padding: 8px 8px 8px 14px; border: 0; background: transparent; color: var(--text); text-align: left; }
.code-editor-view .ai-history-item-main:hover:not(:disabled) { border-color: transparent; background: transparent; }
.code-editor-view .ai-history-item-main strong,
.code-editor-view .ai-history-item-main small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .ai-history-item-main strong { font-size: 12px; }
.code-editor-view .ai-history-item-main small { color: var(--muted); font-size: 10px; }
.code-editor-view .ai-history-item-main small .codicon { margin-right: 3px; font-size: 10px; }
.code-editor-view .ai-history-delete { width: 28px; height: 28px; margin-right: 8px; padding: 0; border-color: transparent; background: transparent; color: var(--muted); }
.code-editor-view .ai-history-delete:hover:not(:disabled) { border-color: var(--border); background: var(--panel-soft); color: #ffb3b3; }
.code-editor-view .ai-chat { position: relative; display: grid; grid-template-rows: minmax(0, 1fr) auto; min-height: 0; flex: 1; }
.code-editor-view .ai-chat-messages { display: grid; align-content: start; gap: 10px; min-height: 0; overflow: hidden auto; padding: 0 12px 12px; }
.code-editor-view .ai-message { display: grid; min-width: 0; gap: 5px; padding: 9px 10px; border: 1px solid var(--border); border-radius: 7px; background: var(--panel-soft); }
.code-editor-view .ai-message strong { color: var(--accent-strong); font-size: 12px; }
.code-editor-view .ai-message-user strong { color: var(--text); }
.code-editor-view .ai-message-tool { opacity: 0.88; }
.code-editor-view .ai-tool-toggle { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; padding: 0; border: 0; background: transparent; color: var(--accent-strong); text-align: left; font-size: 12px; font-weight: 700; }
.code-editor-view .ai-tool-toggle:hover:not(:disabled) { background: transparent; border-color: transparent; }
.code-editor-view .ai-tool-details { display: grid; min-width: 0; max-width: 100%; gap: 8px; }
.code-editor-view .ai-tool-details > div { min-width: 0; max-width: 100%; }
.code-editor-view .ai-tool-details strong { display: block; margin-bottom: 4px; }
.code-editor-view .ai-tool-details pre { max-width: 100%; max-height: 240px; margin: 0; overflow-x: hidden; overflow-y: auto; overflow-wrap: anywhere; padding: 8px; border: 1px solid var(--border); border-radius: 5px; background: var(--editor); color: var(--text); font-family: Consolas, 'Courier New', monospace; font-size: 12px; line-height: 1.45; white-space: pre-wrap; word-break: break-word; }
.code-editor-view .ai-browser-open { display: inline-flex; align-items: center; gap: 6px; padding: 5px 10px; color: var(--accent-strong); font-size: 12px; }
.code-editor-view .ai-image-result { display: grid; width: 100%; min-width: 0; gap: 6px; padding: 6px; border-color: var(--border); background: var(--editor); color: var(--muted); font-size: 10px; text-align: left; }
.code-editor-view .ai-image-result:hover { border-color: var(--accent-strong); background: var(--editor); color: var(--text); }
.code-editor-view .ai-image-result img { width: 100%; max-height: 260px; border-radius: 4px; object-fit: contain; background: var(--panel); }
.code-editor-view .ai-image-result span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .ai-message-content { min-width: 0; max-width: 100%; overflow-wrap: anywhere; color: var(--text); font-size: 12px; word-break: break-word; }
.code-editor-view .ai-message-plain { white-space: pre-wrap; }
.code-editor-view .ai-message-sources { display: grid; gap: 4px; min-width: 0; font-size: 12px; overflow-wrap: anywhere; }
.code-editor-view .ai-message-sources a { color: var(--accent-strong); text-decoration: underline; text-underline-offset: 2px; }
.code-editor-view .ai-message-content * { max-width: 100%; }
.code-editor-view .ai-message-content pre { overflow-x: auto; white-space: pre-wrap; }
.code-editor-view .ai-message-content code { white-space: break-spaces; }
.code-editor-view .ai-message-content table { display: block; overflow-x: auto; }
.code-editor-view .ai-chat-form { display: grid; gap: 8px; padding: 10px 12px 12px; border-top: 1px solid var(--border); background: var(--panel); }
.code-editor-view .ai-chat-form textarea { width: 100%; resize: vertical; min-height: 78px; max-height: 180px; border: 1px solid var(--border); border-radius: 5px; background: var(--input); color: var(--text); padding: 8px; line-height: 1.4; }
.code-editor-view .ai-chat-form button { padding: 7px 10px; }
.code-editor-view .ai-attachment-input { display: none; }
.code-editor-view .ai-attachment-list { display: flex; flex-wrap: wrap; gap: 6px; }
.code-editor-view .ai-attachment-chip { display: grid; grid-template-columns: auto minmax(0, 1fr) auto auto; align-items: center; max-width: 100%; gap: 5px; padding: 4px 5px 4px 7px; border: 1px solid var(--border); border-radius: 5px; background: var(--panel-soft); color: var(--text); font-size: 11px; }
.code-editor-view .ai-attachment-chip > span:not(.codicon) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .ai-attachment-chip > .codicon { color: var(--accent-strong); }
.code-editor-view .ai-attachment-chip small { color: var(--muted); white-space: nowrap; }
.code-editor-view .ai-chat-form .ai-attachment-chip button { display: grid; width: 20px; height: 20px; place-items: center; padding: 0; border-color: transparent; background: transparent; color: var(--muted); }
.code-editor-view .ai-chat-form .ai-attachment-chip button:hover:not(:disabled) { border-color: var(--border); background: var(--button-hover); color: var(--text); }
.code-editor-view .ai-chat-submit-row { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 8px; }
.code-editor-view .ai-chat-submit-row .ai-attach-button { display: grid; width: 36px; height: 36px; place-items: center; padding: 0; }
.code-editor-view .ai-chat-options { display: grid; grid-template-columns: minmax(0, 1fr) minmax(90px, 0.8fr); gap: 8px; }
.code-editor-view .ai-chat-options label { display: grid; min-width: 0; gap: 5px; color: var(--muted); font-size: 12px; }
.code-editor-view .ai-chat-options select { width: 100%; min-width: 0; border: 1px solid var(--border); border-radius: 4px; background: var(--input); color: var(--text); padding: 6px 7px; }
.code-editor-view .setting-row { display: grid; gap: 6px; color: var(--text); font-size: 13px; }
.code-editor-view .setting-row input,
.code-editor-view .setting-row select,
.code-editor-view .setting-row textarea { width: 100%; border: 1px solid var(--border); border-radius: 4px; background: var(--input); color: var(--text); padding: 7px 8px; }
.code-editor-view .setting-title-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.code-editor-view .setting-title-row button { padding: 4px 8px; font-size: 12px; }
.code-editor-view .setting-action-button { padding: 7px 10px; }
.code-editor-view .browser-settings-button, .code-editor-view .browser-extension-download { display: flex; align-items: center; justify-content: center; gap: 6px; }
.code-editor-view .browser-assistant-dialog .connection-content { font-size: 13px; }
.code-editor-view .browser-tab-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; list-style: none; padding: 0; margin: 0; }
.code-editor-view .browser-tab { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 10px; width: 100%; text-align: left; padding: 9px 10px; }
.code-editor-view .browser-tab strong, .code-editor-view .browser-tab small { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.code-editor-view .browser-tab small { color: var(--muted); }
.code-editor-view .browser-extension-download { border: 1px solid var(--border); border-radius: 4px; color: var(--text); background: var(--button); text-decoration: none; }
.code-editor-view .browser-extension-download:hover { background: var(--button-hover); border-color: var(--button-hover-border); }
.code-editor-view .setting-inline-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; }
.code-editor-view .setting-inline-row button { padding: 7px 10px; }
.code-editor-view .keybinding-card { padding: 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--panel-soft); }
.code-editor-view .shortcut-row { display: grid; grid-template-columns: 1fr minmax(86px, 110px); align-items: center; gap: 8px; }
.code-editor-view .setting-hint { color: var(--muted); line-height: 1.45; }
.code-editor-view .checkbox-row { display: flex; align-items: center; gap: 8px; }
.code-editor-view .checkbox-row input { width: auto; }
.code-editor-view .editor-shell { display: grid; grid-template-rows: 40px 46px minmax(0, 1fr) 26px; min-width: 0; min-height: 0; background: var(--editor); }
.code-editor-view .command-bar { display: flex; align-items: center; justify-content: center; min-width: 0; gap: 8px; padding: 5px 12px; border-bottom: 1px solid var(--border); background: var(--panel); }
.code-editor-view .command-center { display: grid; grid-template-columns: auto minmax(120px, 420px) auto; align-items: center; width: min(520px, 100%); height: 29px; padding: 0; border: 1px solid var(--border); border-radius: 6px; background: var(--input); color: var(--muted); text-align: left; box-shadow: inset 0 1px 0 rgb(255 255 255 / 4%); }
.code-editor-view .command-center:hover,
.code-editor-view .command-center:focus-visible { border-color: var(--accent-strong); background: var(--input); outline: none; box-shadow: 0 0 0 1px var(--accent-strong); }
.code-editor-view .command-center > .codicon { padding: 0 8px; font-size: 14px; }
.code-editor-view .command-center-label { min-width: 0; overflow: hidden; color: var(--muted); font-size: 12px; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .command-center-shortcut { margin-right: 6px; padding: 1px 5px; border: 1px solid var(--border); border-radius: 4px; color: var(--muted); font-size: 10px; line-height: 16px; }
.code-editor-view .command-icon-button { display: inline-grid; width: 29px; height: 29px; place-items: center; padding: 0; border-color: var(--border); background: var(--input); color: var(--muted); }
.code-editor-view .command-icon-button:hover:not(:disabled),
.code-editor-view .command-icon-button:focus-visible { border-color: var(--accent-strong); background: var(--input); color: var(--text); outline: none; }
.code-editor-view .command-icon-button.active { border-color: var(--accent-strong); background: var(--context-hover); color: var(--text); }
.code-editor-view .tabs { display: flex; align-items: flex-start; min-width: 0; --scrollbar-size: 8px; overflow-x: auto; overflow-y: hidden; background: var(--panel); border-bottom: 1px solid var(--border); }
.code-editor-view .tab { display: flex; align-items: center; gap: 8px; min-width: 120px; max-width: 240px; height: 35px; padding: 0 8px 0 12px; border: 0; border-right: 1px solid var(--border); border-radius: 0; background: var(--tab); color: var(--muted); }
.code-editor-view .tab.active { background: var(--tab-active); color: var(--text); }
.code-editor-view .tab-name { overflow: hidden; flex: 1; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .dirty-dot { color: #ffffff; font-size: 16px; line-height: 1; }
.code-editor-view .tab-close { display: inline-grid; place-items: center; width: 18px; height: 18px; border-radius: 3px; }
.code-editor-view .tab-close:hover { background: var(--button-hover); }
.code-editor-view .editor-stage { position: relative; min-width: 0; min-height: 0; overflow: hidden; }
.code-editor-view .monaco-host { position: absolute; inset: 0; opacity: 0; pointer-events: none; }
.code-editor-view .monaco-host.visible { opacity: 1; pointer-events: auto; }
.code-editor-view .ssh-terminal { position: absolute; inset: 0; display: grid; grid-template-rows: 34px minmax(0, 1fr); min-width: 0; min-height: 0; overflow: hidden; background: var(--editor); }
.code-editor-view .ssh-terminal-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 0 12px; border-bottom: 1px solid var(--border); background: var(--panel); color: var(--text); font-size: 12px; font-weight: 600; }
.code-editor-view .ssh-terminal-header small { color: var(--muted); font-weight: 500; }
.code-editor-view .ssh-terminal-host { min-width: 0; min-height: 0; overflow: hidden; }
.code-editor-view .ssh-terminal-host .terminal { width: 100%; height: 100%; }
.code-editor-view .ssh-terminal-fallback { min-width: 0; min-height: 0; margin: 0; overflow: auto; padding: 10px 12px; background: var(--editor); color: var(--text); font-family: Consolas, 'Courier New', monospace; font-size: 13px; line-height: 1.45; white-space: pre-wrap; }
.code-editor-view .editor-stage.preview-open .monaco-host.visible,
.code-editor-view .editor-stage.preview-open .image-preview,
.code-editor-view .editor-stage.preview-open .ssh-terminal,
.code-editor-view .editor-stage.preview-open .git-editor-tab,
.code-editor-view .editor-stage.preview-open .empty-state,
.code-editor-view .editor-stage.preview-open .unsupported-preview { right: var(--preview-pane-size); }
.code-editor-view .preview-pane { position: absolute; inset: 0 0 0 auto; z-index: 4; display: grid; grid-template-rows: 34px auto minmax(0, 1fr); width: var(--preview-pane-size); border-left: 1px solid var(--border); background: var(--editor); color: var(--text); box-shadow: -12px 0 24px rgb(0 0 0 / 14%); }
.code-editor-view .preview-pane-resizer { position: absolute; top: 0; left: -3px; z-index: 6; width: 6px; height: 100%; background: transparent; cursor: col-resize; }
.code-editor-view .preview-pane-resizer:hover,
.code-editor-view.preview-resizing .preview-pane-resizer { background: var(--accent); opacity: 0.35; }
.code-editor-view.preview-resizing .preview-frame { pointer-events: none; }
.code-editor-view .preview-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 8px 0 12px; border-bottom: 1px solid var(--border); background: var(--panel); color: var(--muted); font-size: 12px; font-weight: 600; }
.code-editor-view .preview-header > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .preview-header-actions { display: flex; min-width: 0; align-items: center; gap: 4px; }
.code-editor-view .preview-provider { max-width: clamp(70px, 12vw, 134px); min-width: 0; height: 26px; padding: 0 3px; border: 1px solid var(--border); border-radius: 4px; background: var(--button); color: var(--text); font: inherit; }
.code-editor-view .preview-external-link { display: inline-grid; place-items: center; border: 1px solid var(--border); border-radius: 4px; background: var(--button); color: var(--text); text-decoration: none; }
.code-editor-view .preview-external-link:hover,
.code-editor-view .preview-external-link:focus-visible { border-color: var(--button-hover-border); background: var(--button-hover); outline: none; }
.code-editor-view .preview-content { min-height: 0; overflow: auto; padding: 18px; background: var(--editor); color: var(--text); }
.code-editor-view .markdown-preview { font-size: 14px; line-height: 1.55; }
.code-editor-view .preview-frame { width: 100%; height: 100%; border: 0; background: #ffffff; color-scheme: light; }
.code-editor-view .preview-viewport-host { position: relative; grid-row: 3; min-width: 0; min-height: 0; overflow: hidden; }
.code-editor-view .preview-header-actions .icon-button[aria-expanded="true"] { background: var(--button-hover); color: var(--accent); }
.code-editor-view .preview-viewport-host > .preview-frame { position: absolute; top: 0; left: 0; }
.code-editor-view .preview-viewport-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; padding: 4px 8px; border-bottom: 1px solid var(--border); font-size: 11px; }
.code-editor-view .preview-viewport-controls select { width: 104px; }
.code-editor-view .preview-viewport-controls input { width: 62px; min-width: 0; }
.code-editor-view .preview-viewport-controls input,
.code-editor-view .preview-viewport-controls select,
.code-editor-view .preview-viewport-controls button { height: 25px; padding: 2px 4px; border: 1px solid var(--border); border-radius: 3px; background: var(--input); color: var(--text); }
.code-editor-view .preview-viewport-controls output { margin-left: auto; min-width: 30px; text-align: right; color: var(--muted); }
.code-editor-view .image-preview { position: absolute; inset: 0; display: grid; grid-template-rows: minmax(0, 1fr) auto; align-items: center; justify-items: center; gap: 18px; padding: 24px; overflow: auto; background: var(--editor); }
.code-editor-view .image-preview > img { max-width: 100%; max-height: 100%; object-fit: contain; box-shadow: 0 12px 32px var(--shadow); }
.code-editor-view .image-preview-meta { display: grid; justify-items: center; gap: 4px; max-width: min(680px, 100%); color: var(--muted); font-size: 12px; text-align: center; }
.code-editor-view .image-preview-meta strong { max-width: 100%; overflow: hidden; color: var(--text); font-size: 13px; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .unsupported-preview { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 10px; padding: 28px; overflow: auto; background: var(--editor); color: var(--muted); text-align: center; }
.code-editor-view .unsupported-preview .codicon { color: var(--accent-strong); font-size: 42px; }
.code-editor-view .unsupported-preview h2 { margin: 0; color: var(--text); font-size: clamp(18px, 3vw, 28px); font-weight: 650; }
.code-editor-view .unsupported-preview p { max-width: 560px; margin: 0; line-height: 1.6; }
.code-editor-view .unsupported-preview small { max-width: min(680px, 100%); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .empty-state { position: absolute; inset: 0; display: grid; place-content: center; justify-items: center; gap: 14px; padding: 28px; color: var(--muted); text-align: center; }
.code-editor-view .empty-state h2 { margin: 0; color: var(--text); font-size: clamp(22px, 4vw, 36px); font-weight: 650; }
.code-editor-view .empty-state p { max-width: 560px; margin: 0; line-height: 1.6; }
.code-editor-view .status-bar { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 0 8px 0 10px; background: var(--status); color: var(--status-text); font-size: 12px; }
.code-editor-view .status-left-group,
.code-editor-view .status-right-group { display: flex; align-items: center; min-width: 0; gap: 8px; }
.code-editor-view .status-left-group { flex: 1; }
.code-editor-view .status-right-group { justify-content: flex-end; }
.code-editor-view .status-bar span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view #status-left { min-width: 0; }
.code-editor-view #save-file { flex: 0 0 auto; height: 20px; padding: 0 7px; border-color: var(--status-control-border); background: var(--status-control-bg); color: var(--status-text); font-size: 11px; }
.code-editor-view #save-file:hover:not(:disabled) { background: var(--status-control-hover); }
.code-editor-view .status-right-group select { width: 132px; height: 21px; border: 1px solid var(--border); border-radius: 3px; background: var(--editor); color: var(--text); font-size: 12px; }
.code-editor-view .status-right-group select:hover:not(:disabled),
.code-editor-view .status-right-group select:focus { border-color: var(--accent-strong); background: var(--input); color: var(--text); outline: none; }
.code-editor-view .status-right-group select:disabled { opacity: 0.5; }
/* Git uses the explorer's rows, icons and tabs. The indent guide connects a commit to its files. */
.code-editor-view .git-sections, .code-editor-view .git-branch-panel, .code-editor-view .git-worktree { display: flex; min-height: 0; flex-direction: column; }
.code-editor-view .git-sections, .code-editor-view .git-branch-panel { flex: 1; overflow: hidden; }
.code-editor-view .git-status-panel { flex: 0 1 auto; max-height: 56%; min-height: 0; overflow: auto; }
.code-editor-view .git-remote-toolbar { display: flex; gap: 3px; padding: 4px 8px; flex-wrap: wrap; }
.code-editor-view .git-remote-toolbar button { display: flex; align-items: center; gap: 4px; padding: 4px; border: 0; background: transparent; font-size: 12px; white-space: nowrap; }
.code-editor-view .git-remote-toolbar button:first-child { flex: 1; min-width: 70px; }
.code-editor-view .git-remote-toolbar .name { overflow: hidden; text-overflow: ellipsis; }
.code-editor-view .git-remote-toolbar button:hover:enabled, .code-editor-view .git-remote-toolbar button[aria-pressed="true"] { background: var(--button-hover); }
.code-editor-view .git-remote-toolbar button:disabled:not(:first-child) { opacity: .55; }
.code-editor-view .git-remote-details { padding: 0 12px 4px; font-size: 12px; color: var(--muted); overflow-wrap: anywhere; }
.code-editor-view .git-remote-details summary { cursor: pointer; }
.code-editor-view .git-remote-details > :not(summary) { margin-top: 6px; }
.code-editor-view .git-credential input { min-width: 0; }
.code-editor-view .git-remote-details small { display: block; font-size: 12px; }
.code-editor-view .git-credential { padding-top: 6px; border-top: 1px solid var(--border); }
.code-editor-view .git-history-heading .git-inline-action { margin-left: auto; flex-shrink: 0; }
.code-editor-view .git-header-content { flex: 1; min-width: 0; display: grid; align-items: center; }
.code-editor-view .git-header-content > * { grid-area: 1 / 1; min-width: 0; }
.code-editor-view .git-header-content .panel-title[aria-hidden="true"] { visibility: hidden; }
.code-editor-view .git-progress { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.code-editor-view .git-progress > .codicon { flex: none; color: var(--accent-strong); }
.code-editor-view .git-progress-copy { flex: 1; min-width: 0; display: grid; gap: 2px; }
.code-editor-view .git-progress-copy > * { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .git-progress-copy strong { font-weight: 600; }
.code-editor-view .git-progress-copy span, .code-editor-view .git-progress small { color: var(--muted); font-size: 11px; }
.code-editor-view .git-progress small { flex: none; font-variant-numeric: tabular-nums; }
.code-editor-view .git-commit-form { display: grid; gap: 5px; padding: 7px 10px; }
.code-editor-view .git-commit-form textarea {
  width: 100%; min-width: 0; box-sizing: border-box; padding: 4px 6px; border: 1px solid var(--border);
  border-radius: 3px; background: var(--input); color: var(--text); font: inherit; font-size: 12px;
}
.code-editor-view .git-commit-form textarea { resize: vertical; min-height: 34px; }
.code-editor-view .git-commit-button { display: flex; min-width: 0; align-items: center; justify-content: center; gap: 4px; padding: 3px 8px; font-size: 12px; overflow-wrap: anywhere; }
.code-editor-view .git-commit-button:disabled { opacity: .55; }
.code-editor-view .git-section-heading { flex: none; margin: 0; padding: 5px 12px; border-top: 1px solid var(--border); background: var(--panel-soft); color: var(--text); font-size: 12px; font-weight: 600; }
.code-editor-view .git-worktree .git-section-heading { padding: 0; }
.code-editor-view .git-section-heading button { display: flex; width: 100%; gap: 5px; align-items: center; padding: 5px 8px; border: 0; border-radius: 0; background: transparent; text-align: left; }
.code-editor-view .git-section-heading small { margin-left: auto; padding: 0 5px; color: var(--muted); }
.code-editor-view .git-worktree-files, .code-editor-view .git-branch-list { min-height: 0; overflow: auto; padding: 3px 0; }
.code-editor-view .git-worktree-files .git-file-row { padding-inline: 14px; font-size: 13px; }
.code-editor-view .git-unavailable { margin: 3px 12px; color: var(--muted); font-size: 12px; }
.code-editor-view .git-unavailable summary { padding-block: 3px; cursor: pointer; }
.code-editor-view .git-unavailable-row { display: flex; justify-content: space-between; gap: 6px; padding: 3px 0 3px 8px; }
.code-editor-view .git-unavailable-row span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .git-unavailable-row small { flex-shrink: 0; }
.code-editor-view .git-branch-list { max-height: 35%; }
.code-editor-view .git-branch-row { padding-inline: 14px; font-size: 13px; }
.code-editor-view .git-branch-list .git-list-row { grid-template-columns: minmax(0, 1fr) auto; }
.code-editor-view .git-branch-row small { margin-left: auto; color: var(--muted); font-size: 11px; }
.code-editor-view .git-history-heading { display: flex; flex: none; align-items: baseline; gap: 8px; margin: 0; padding: 6px 12px; border-top: 1px solid var(--border); font-size: 12px; font-weight: 600; }
.code-editor-view .git-history-heading span { overflow: hidden; color: var(--muted); font-weight: 400; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .git-list { flex: 1; min-height: 0; overflow: auto; padding-bottom: 12px; font-size: 13px; }
.code-editor-view .git-list-row { display: grid; grid-template-columns: minmax(0, 1fr) 24px; align-items: center; padding-right: 4px; }
.code-editor-view .git-change-row { grid-template-columns: 20px minmax(0, 1fr) auto 24px; padding-left: 6px; }
.code-editor-view .git-change-row .git-file-row { padding-inline: 2px 6px; }
.code-editor-view .git-change-checkbox { width: 14px; height: 14px; margin: 0; accent-color: var(--accent-strong); }
.code-editor-view .git-change-more { grid-column: 4; }
.code-editor-view .git-list-row:hover { background: var(--button-hover); }
.code-editor-view .git-list-row.selected { background: var(--context-hover); }
.code-editor-view .git-list-row .tree-row { min-width: 0; background: transparent; }
.code-editor-view .git-list-row button:focus-visible { outline: 1px solid var(--accent-strong); outline-offset: -1px; }
.code-editor-view .git-commit-row { min-height: 39px; gap: 5px; }
.code-editor-view .git-commit-icon { color: var(--accent-strong); }
.code-editor-view .git-commit-copy { flex: 1; display: grid; min-width: 0; gap: 1px; }
.code-editor-view .git-commit-copy strong, .code-editor-view .git-commit-copy small, .code-editor-view .git-file-row small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .git-commit-copy small { display: flex; gap: 8px; }
.code-editor-view .git-commit-copy small > span { overflow: hidden; text-overflow: ellipsis; }
.code-editor-view .git-commit-copy small > code { flex-shrink: 0; }
.code-editor-view .git-commit-copy strong { font-size: 12px; font-weight: 600; }
.code-editor-view .git-commit-copy small, .code-editor-view .git-file-row small, .code-editor-view .git-commit-row code { color: var(--muted); font-size: 11px; }
.code-editor-view .git-row-action, .code-editor-view .git-inline-action { display: inline-grid; width: 22px; height: 22px; place-items: center; padding: 0; border: 0; background: transparent; color: var(--muted); }
.code-editor-view .git-row-action { opacity: 0; }
.code-editor-view .git-list-row:hover .git-row-action, .code-editor-view .git-list-row:focus-within .git-row-action,
.code-editor-view .git-row-action[aria-busy="true"] { opacity: 1; }
.code-editor-view .git-commit-files { margin: 0 0 4px 13px; border-left: 1px solid var(--border); }
.code-editor-view .git-base { display: flex; align-items: center; gap: 8px; padding: 2px 8px; }
.code-editor-view .git-base, .code-editor-view .git-more { color: var(--muted); font-size: 12px; }
.code-editor-view .git-more { padding-left: 16px; }
.code-editor-view .git-file-row { min-height: 26px; }
.code-editor-view .git-file-row .icon, .code-editor-view .git-file-change { flex-shrink: 0; }
.code-editor-view .git-file-row .name { flex: 0 0 auto; max-width: calc(100% - 50px); }
.code-editor-view .git-file-row small { flex: 0 2 auto; }
.code-editor-view .git-file-change { margin-left: auto; font-size: 11px; font-weight: 600; }
.code-editor-view .git-file-change.untracked, .code-editor-view .git-file-change.added { color: #89d185; }
.code-editor-view .git-file-change.modified { color: #e2c08d; }
.code-editor-view .git-file-change.deleted, .code-editor-view .git-message.git-write-error { color: #f48771; }
.code-editor-view.theme-vs .git-file-change.untracked, .code-editor-view.theme-vs .git-file-change.added { color: #28632d; }
.code-editor-view.theme-vs .git-file-change.modified { color: #835a14; }
.code-editor-view.theme-vs .git-file-change.deleted, .code-editor-view.theme-vs .git-message.git-write-error { color: #a1260d; }
.code-editor-view .git-message { margin: 0; padding: 8px 12px; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.code-editor-view .git-tab small { flex: none; color: var(--muted); font-size: 11px; }
.code-editor-view .git-editor-tab { position: absolute; inset: 0; display: flex; min-width: 0; min-height: 0; flex-direction: column; background: var(--editor); }
.code-editor-view .git-editor-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 28px; padding: 2px 12px; border-bottom: 1px solid var(--border); color: var(--muted); font-size: 12px; }
.code-editor-view .git-editor-path { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .git-editor-path .codicon { margin-right: 6px; vertical-align: middle; }
.code-editor-view .git-editor-revisions { flex-shrink: 0; }
.code-editor-view .git-editor-host { flex: 1; min-width: 0; min-height: 0; overflow: hidden; }
@media (hover: none) {
  .code-editor-view .git-branch-list .git-row-action { width: 32px; height: 34px; }
  .code-editor-view .git-row-action { opacity: 1; }
  .code-editor-view .git-change-row { grid-template-columns: 28px minmax(0, 1fr) auto 32px; min-height: 34px; }
  .code-editor-view .git-change-row .git-row-action { width: 32px; height: 32px; }
  .code-editor-view .git-change-checkbox { width: 20px; height: 20px; }
}
.code-editor-view .editor-dialog-backdrop { position: fixed; inset: 0; z-index: 40; display: grid; place-items: center; padding: 18px; background: rgb(0 0 0 / 46%); backdrop-filter: blur(2px); }
.code-editor-view .editor-dialog { display: grid; gap: 14px; width: min(560px, 100%); max-height: min(760px, calc(100vh - 36px)); overflow: auto; padding: 18px; border: 1px solid var(--border); border-radius: 8px; background: var(--panel); color: var(--text); box-shadow: 0 20px 60px var(--shadow); }
.code-editor-view .editor-dialog-header { display: flex; align-items: center; gap: 10px; min-width: 0; }
.code-editor-view .editor-dialog-header .codicon { flex: 0 0 auto; color: var(--accent-strong); font-size: 18px; }
.code-editor-view .editor-dialog-header .codicon-warning,
.code-editor-view .editor-dialog-header .codicon-error { color: #ffb3b3; }
.code-editor-view .editor-dialog h2 { min-width: 0; margin: 0; overflow: hidden; font-size: 15px; font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
.code-editor-view .editor-dialog-message { margin: 0; overflow-wrap: anywhere; color: var(--text); font-size: 13px; line-height: 1.55; white-space: pre-wrap; word-break: break-word; }
.code-editor-view .editor-dialog-input-row { display: grid; gap: 6px; color: var(--muted); font-size: 12px; }
.code-editor-view .editor-dialog-input-row input,
.code-editor-view .editor-dialog-input-row select { width: 100%; border: 1px solid var(--border); border-radius: 5px; background: var(--input); color: var(--text); padding: 8px 9px; }
.code-editor-view .editor-dialog-input-row input:focus,
.code-editor-view .editor-dialog-input-row select:focus { border-color: var(--accent-strong); outline: none; box-shadow: 0 0 0 1px var(--accent-strong); }
.code-editor-view .editor-dialog-option { display: flex; align-items: flex-start; gap: 9px; padding: 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--panel-soft); cursor: pointer; }
.code-editor-view .editor-dialog-option.disabled { cursor: not-allowed; opacity: 0.62; }
.code-editor-view .editor-dialog-option > input { flex: 0 0 auto; width: auto; margin: 2px 0 0; accent-color: var(--accent-strong); }
.code-editor-view .editor-dialog-option-copy { display: grid; min-width: 0; gap: 3px; }
.code-editor-view .editor-dialog-option-copy strong { color: var(--text); font-size: 13px; font-weight: 600; }
.code-editor-view .editor-dialog-option-copy small { color: var(--muted); font-size: 11px; line-height: 1.45; }
.code-editor-view .ai-interaction-dialog-container { min-width: 0; padding: 8px 0; }
.code-editor-view .ai-interrupt-hint { color: var(--muted); }
.code-editor-view .ai-interaction-dialog { display: grid; gap: 14px; width: min(520px, 100%); max-height: 100%; overflow: auto; padding: 18px; border: 1px solid var(--border); border-radius: 8px; background: var(--panel); color: var(--text); box-shadow: 0 16px 44px var(--shadow); }
.code-editor-view .ai-interaction-dialog h2 { min-width: 0; margin: 0; font-size: 15px; font-weight: 700; }
.code-editor-view .editor-dialog-question-options { display: grid; gap: 7px; }
.code-editor-view .editor-dialog-choice { display: grid; gap: 3px; width: 100%; padding: 10px; border: 1px solid var(--border); border-radius: 6px; background: var(--panel-soft); color: var(--text); text-align: left; }
.code-editor-view .editor-dialog-choice:hover,
.code-editor-view .editor-dialog-choice.selected { border-color: var(--accent-strong); background: var(--context-hover); }
.code-editor-view .editor-dialog-choice strong { font-size: 13px; }
.code-editor-view .editor-dialog-choice small { color: var(--muted); font-size: 11px; line-height: 1.45; }
.code-editor-view .editor-dialog-input-row textarea { width: 100%; resize: vertical; min-height: 70px; border: 1px solid var(--border); border-radius: 5px; background: var(--input); color: var(--text); padding: 8px 9px; }
.code-editor-view .editor-dialog-input-row textarea:focus { border-color: var(--accent-strong); outline: none; box-shadow: 0 0 0 1px var(--accent-strong); }
.code-editor-view .editor-dialog-actions button:disabled { cursor: not-allowed; opacity: 0.55; }
.code-editor-view .ssh-dialog { width: min(620px, 100%); max-height: min(760px, calc(100vh - 36px)); overflow: auto; }
.code-editor-view .ssh-dialog-grid { display: grid; grid-template-columns: minmax(0, 1fr) 120px; gap: 10px; }
.code-editor-view .editor-dialog-actions { position: sticky; bottom: -18px; display: flex; justify-content: flex-end; gap: 8px; margin: 0 -18px -18px; padding: 12px 18px 18px; border-top: 1px solid var(--border); background: var(--panel); }
.code-editor-view .editor-dialog-actions button,
.code-editor-view .editor-dialog-actions a { min-width: 76px; padding: 7px 12px; text-align: center; text-decoration: none; }
.code-editor-view .editor-dialog-actions a { display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--border); border-radius: 4px; cursor: pointer; }
.code-editor-view .editor-dialog-actions .primary { border-color: var(--accent); background: var(--accent); color: #ffffff; }
.code-editor-view .editor-dialog-actions .primary:hover:not(:disabled) { border-color: var(--accent-strong); background: var(--accent-strong); }
.code-editor-view .editor-dialog-actions .primary.danger { border-color: #b8383d; background: #b8383d; }
.code-editor-view .editor-dialog-actions .primary.danger:hover:not(:disabled) { border-color: #d95055; background: #d95055; }

@media (max-width: 760px) {
  .code-editor-view.app-shell { grid-template-columns: 44px minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); height: 100dvh; }
  .code-editor-view.app-shell.side-panel-hidden { grid-template-columns: 44px minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }
  .code-editor-view .activity-bar { grid-row: 1 / -1; }
  .code-editor-view .editor-shell { grid-column: 2; grid-row: 1; }
  .code-editor-view.app-shell:not(.side-panel-hidden) .editor-shell { display: none; }
  .code-editor-view .side-panel { z-index: 2; grid-column: 2; grid-row: 1; width: 100%; height: 100%; border-top: 0; border-right: 0; }
  .code-editor-view.side-panel-hidden .side-panel { display: none; }
  .code-editor-view .side-panel-resizer { display: none; }
  .code-editor-view .activity-button { width: 44px; height: 44px; }
  .code-editor-view .ai-panel-header { gap: 10px; padding-right: 12px; }
  .code-editor-view .ai-header-actions { width: max-content; justify-content: flex-end; gap: 8px; }
  .code-editor-view .ai-header-actions .icon-button { width: 36px; height: 36px; }
  .code-editor-view .ai-context-length { font-size: 10px; }
  .code-editor-view .shortcut-row { grid-template-columns: 1fr; }
  .code-editor-view .command-center-shortcut { display: none; }
  .code-editor-view .status-right-group { display: none; }
  .code-editor-view .editor-stage.preview-open .monaco-host.visible,
  .code-editor-view .editor-stage.preview-open .image-preview,
  .code-editor-view .editor-stage.preview-open .ssh-terminal,
  .code-editor-view .editor-stage.preview-open .git-editor-tab,
  .code-editor-view .editor-stage.preview-open .empty-state,
  .code-editor-view .editor-stage.preview-open .unsupported-preview { right: 0; bottom: 45%; }
  .code-editor-view .preview-pane { inset: auto 0 0 0; width: auto; height: 45%; border-top: 1px solid var(--border); border-left: 0; box-shadow: 0 -12px 24px rgb(0 0 0 / 14%); }
  .code-editor-view .preview-pane-resizer { display: none; }
  .code-editor-view .editor-dialog-actions { flex-direction: column-reverse; }
  .code-editor-view .editor-dialog-actions button { width: 100%; }
}

.code-editor-view .connection-content { padding: 12px; overflow: auto; display: flex; flex-direction: column; gap: 12px; }
.code-editor-view .connection-content p { margin: 0; font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.code-editor-view .local-executor-content label, .code-editor-view .local-executor-content form { display: flex; flex-direction: column; gap: 8px; font-size: 12px; }
.code-editor-view .local-executor-content textarea, .code-editor-view .local-executor-content select, .code-editor-view .connection-content input:not([type="checkbox"]) { width: 100%; min-width: 0; padding: 8px; border: 1px solid var(--border); border-radius: 4px; color: inherit; background: var(--input); }
.code-editor-view .local-whitelist-field { display: flex; flex-direction: column; gap: 8px; }
.code-editor-view .connection-content h3 { margin: 0; font-size: 13px; }
.code-editor-view .local-executor-content textarea { resize: vertical; font-family: monospace; }
.code-editor-view .local-executor-content .local-check { flex-direction: row; align-items: flex-start; }
.code-editor-view .local-check input { margin-top: 3px; }
.code-editor-view .local-warning { color: var(--warning, #c68b38); }
.code-editor-view .local-tasks { display: flex; flex-direction: column; gap: 8px; }
.code-editor-view .local-task { min-width: 0; padding: 10px; border: 1px solid var(--border); border-radius: 4px; }
.code-editor-view .local-task-header { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.code-editor-view .local-task-summary { flex: 1 1 220px; min-width: 0; }
.code-editor-view .local-task-id { font-size: 11px; overflow-wrap: anywhere; }
.code-editor-view .local-task-reason { color: var(--muted); }
.code-editor-view .local-task-status { font-size: 12px; white-space: nowrap; }
.code-editor-view .local-task-status-unknown { color: var(--warning, #c68b38); }
.code-editor-view .local-task-actions { display: flex; gap: 6px; }
.code-editor-view .local-task-details { display: flex; flex-direction: column; gap: 8px; margin-top: 10px; }
.code-editor-view .local-task-details h4 { margin: 0; font-size: 12px; }
.code-editor-view .local-task-details pre { margin: 0; padding: 8px; max-height: 260px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; font-size: 12px; color: inherit; background: var(--input); border-radius: 4px; }
.code-editor-view .connection-dialog { width: min(760px, calc(100vw - 32px)); max-height: calc(100dvh - 40px); padding: 16px; }
.code-editor-view .connection-dialog .editor-dialog-header h2 { flex: 1; }
.code-editor-view .connection-dialog .connection-content { min-height: 0; min-width: 0; }
.code-editor-view .local-status-button, .code-editor-view .browser-status-button { position: relative; }
.code-editor-view .local-status-dot, .code-editor-view .browser-status-dot { position: absolute; top: 3px; right: 3px; width: 7px; height: 7px; border-radius: 50%; background: var(--muted); box-shadow: 0 0 0 1px var(--panel); }
.code-editor-view .local-status-connected .local-status-dot, .code-editor-view .browser-status-connected .browser-status-dot { background: #3fb950; }
.code-editor-view .local-status-connecting .local-status-dot, .code-editor-view .browser-status-connecting .browser-status-dot { background: #d29922; }
.code-editor-view .local-status-unreachable .local-status-dot { background: #f85149; }

</style>
