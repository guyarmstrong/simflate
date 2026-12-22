// Scenes mode's right panel (session 35): Scene | Studio | Export.
// Scene: the file's scenes as a compact tree (KeyShot-like): each scene's
// items (forms, groups such as a vine's stem or branches, later CAD models),
// hung under parents; a form's pieces listed under it. Below the tree, the
// picked item's place. Studio: lights, background, floor (cameras later).
// Export: the picture and the Render button.

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, CopyPlus, Save, Lock, LockOpen, ChevronDown, ChevronRight, Copy, Eye, EyeOff, FolderPlus, Plus, RotateCcw, ArrowDownToLine, ArrowDownToDot, Crosshair, ClipboardPaste, Trash2, Box, Clapperboard, Download, FileInput, FolderOpen, Video, SunMedium, Ungroup, RectangleHorizontal, RectangleVertical, PanelTop, Link2, Tag } from 'lucide-react';
import { useApp } from '../state/store';
import { formPieceCount } from '../model/formPieces';
import { fileSnapshots, recentSnapshots, useLibrary } from '../library/library';
import type { Snapshot } from '../library/db';
import { PIECE_HOME, scenes, useScenes, type SceneItem, type SceneLabel, type SimScene, type PlacePreset } from '../state/scenes';
import { RenderSection } from './RenderSection';
import { openMaterialMenu } from './MaterialMenu';
import { WebPreview } from './WebPreview';
import { PanelTabs } from './ExportTab';
import { SceneExports, SceneSimflateFile } from './SceneExports';
import { ContextMenu, SceneRowMenu } from './SceneMenus';
import { FormScreen } from './FormCard';
import { InfoTip, NumField, Segmented, Select, SetRow, SliderField, Toggle } from './controls';
import { viewBridge } from '../viewer/viewBridge';
import { FormIcon } from './icons';
import type { OnScreen } from './exports';
import { exportScene, importFormFiles, importSceneFiles, SCENE_EXT } from '../io/simfiles';
import { pickFiles, pickFolder } from '../io/files';
import { cantRead, formatOf, MODEL_ACCEPT, MODEL_FORMATS, modelParts, models, pictureName, pictureRefs, useModels, type ModelUnits, type SimModel } from '../state/models';
import { DOF_START, lensOfFov, orbitOf, SHADOW_BLACK, studio, useStudio } from '../state/studio';
import { ColorSwatch } from './ColorPicker';
import { useRender } from '../viewer/renderStore';
import { useDragOffset } from './dragDialog';

type Tab = 'scene' | 'camera' | 'environment' | 'export';

export function RenderPanel(_: { onScreen: () => OnScreen | null }) {
  const [tab, setTab] = useState<Tab>('scene');
  const TABS: { id: Tab; label: string }[] = [
    { id: 'scene', label: 'Scene' },
    { id: 'camera', label: 'Camera' },
    { id: 'environment', label: 'Environment' },
    { id: 'export', label: 'Export' },
  ];
  return (
    <aside className="panel">
      <PanelTabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'scene' && <SceneTab />}
      {/* Camera and Environment in tabs of their own (Guy, session 49: room for the lists and more controls). */}
      {tab === 'camera' && (
        <section className="grow studio-tab studio-one">
          <CameraTab />
        </section>
      )}
      {tab === 'environment' && (
        <section className="grow studio-tab studio-one">
          <EnvironmentTab />
        </section>
      )}
      {tab === 'export' && (
        <section className="grow export-split">
          <SceneSimflateFile />
          <div className="export-block">
            <h3 className="export-head">3D files</h3>
            <WebPreview />
            <SceneExports />
          </div>
          <div className="export-block export-pictures">
            <h3 className="export-head">Pictures</h3>
            <RenderSection show="output" />
          </div>
        </section>
      )}
    </aside>
  );
}

/** Camera tab (session 39, Guy; KeyShot's, simplified; its own tab since session 49):
 *  Free view first, then the saved cameras (right-click: Duplicate, Rename, Delete).
 *  Moving the view through a saved camera marks it changed (a dot), with Save and
 *  Revert on its row; a locked camera can't be moved. Settings: Position (distance,
 *  orbit, height, twist, standard views) and Lens (keeps the framing, so the
 *  perspective changes; depth of field). */
function CameraTab() {
  const cams = useStudio((s) => s.cameras);
  const camId = useStudio((s) => s.cameraId);
  const changed = useStudio((s) => s.camChanged);
  const fov = useStudio((s) => s.fov);
  const dof = useStudio((s) => s.dof);
  const focusPick = useStudio((s) => s.focusPick);
  const [asking, setAsking] = useState<{ id: string; name: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [menu, setMenu] = useState<{ id: string; name: string; at: { x: number; y: number } } | null>(null);
  // The sliders follow the view as it's moved by hand (once a frame at most).
  const [, setTick] = useState(0);
  useEffect(() => {
    let raf = 0;
    const off = viewBridge.onUserMove(() => {
      if (!raf)
        raf = requestAnimationFrame(() => {
          raf = 0;
          setTick((t) => t + 1);
        });
    });
    return () => {
      off();
      cancelAnimationFrame(raf);
    };
  }, []);
  const v = viewBridge.get();
  const at = v ? orbitOf(v) : { distance: 1000, orbit: 0, incline: 0 };
  const roll = Math.round(v?.roll ?? 0);
  const cam = cams.find((c) => c.id === camId);
  const locked = !!cam?.locked;
  const bump = () => setTick((t) => t + 1);
  // Off keeps the focus and aperture last set, greyed, for when it's turned on again (Guy, session 49).
  const dofLast = useRef(dof ?? DOF_START);
  if (dof) dofLast.current = dof;
  const dofNow = dof ?? dofLast.current;
  const VIEWS: { id: string; label: string; orbit: number; incline: number }[] = [
    { id: 'front', label: 'Front', orbit: 0, incline: 0 },
    { id: 'back', label: 'Back', orbit: 180, incline: 0 },
    { id: 'left', label: 'Left', orbit: -90, incline: 0 },
    { id: 'right', label: 'Right', orbit: 90, incline: 0 },
    { id: 'top', label: 'Top', orbit: 0, incline: 89.5 },
    { id: 'three', label: 'Three-quarter', orbit: -38.7, incline: 30 },
  ];
  const rename = (id: string, now: string) => {
    setName(now);
    setEditing(id);
  };
  return (
    <div className="studio-block" data-testid="studio-camera">
      <div className="studio-list" data-testid="cameras">
        <div className="studio-list-head">
          <h3 className="studio-block-title">Cameras</h3>
          <button className="icon-btn" onClick={() => studio.addCamera()} title="Save the view as it is now as a new camera" data-testid="cameras-add">
            <Plus size={14} />
            <span className="icon-btn-label">Camera</span>
          </button>
        </div>
        <SizedList id="camera-list" picked={camId ?? 'free'} rows={6}>
          <div className="scene-tree studio-tree">
            <div className={`tree-row studio-row${!camId ? ' on' : ''}`} onClick={() => studio.pickFree()} title="Move round freely; no saved camera changes" data-testid="camera-free">
              <span />
              <span />
              <span className="name">
                <Video size={13} />
                <span>Free camera</span>
              </span>
              <span />
              <span />
            </div>
            {cams.map((c) => {
              const on = c.id === camId;
              return (
                <div
                  key={c.id}
                  className={`tree-row studio-row${on ? ' on' : ''}`}
                  onClick={() => studio.pickCamera(c.id)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    setMenu({ id: c.id, name: c.name, at: { x: e.clientX, y: e.clientY } });
                  }}
                  title="Look through this camera (right-click for more)"
                  data-testid="cameras-row"
                >
                  <span />
                  <span />
                  <span className="name">
                    <Video size={13} />
                    {editing === c.id ? (
                      <input
                        className="tree-input"
                        value={name}
                        autoFocus
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setName(e.target.value)}
                        onBlur={() => {
                          setEditing(null);
                          if (name.trim() && name !== c.name) studio.renameCamera(c.id, name.trim());
                        }}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                          if (e.key === 'Escape') setEditing(null);
                        }}
                      />
                    ) : (
                      <span
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          rename(c.id, c.name);
                        }}
                        title="Double-click to rename"
                      >
                        {c.name}
                        {on && changed && <span className="cam-changed" title="Moved since it was saved" />}
                      </span>
                    )}
                  </span>
                  <span />
                  <span className="acts cam-acts" onClick={(e) => e.stopPropagation()}>
                    {on && changed && (
                      <>
                        <button className="icon-btn cam-save" title="Save the view to this camera" onClick={() => studio.updateCamera(c.id)} data-testid="camera-save">
                          <Save size={13} />
                        </button>
                        <button className="icon-btn" title="Revert: back to this camera as saved" onClick={() => studio.revertCamera(c.id)} data-testid="camera-revert">
                          <RotateCcw size={13} />
                        </button>
                      </>
                    )}
                    <button className={`icon-btn${c.locked ? ' on' : ''}`} title={c.locked ? 'Locked: the view can’t be moved through it. Click to unlock' : 'Lock it, so the view can’t be knocked'} onClick={() => studio.toggleLock(c.id)} data-testid="camera-lock">
                      {c.locked ? <Lock size={12} /> : <LockOpen size={12} />}
                    </button>
                    <button className="icon-btn" title="Delete" onClick={() => setAsking({ id: c.id, name: c.name })}>
                      <Trash2 size={12} />
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        </SizedList>
        {!cams.length && <p className="muted small">Set up the view, then + Camera to keep it. Every scene can use every camera.</p>}
      </div>

      <div className={`studio-settings${locked ? ' is-off' : ''}`}>
        <label className="sub-label">Position</label>
        <SetRow label="Distance" info="How far the camera stands from the point it looks at (mm). The framing changes; the lens doesn't.">
          <SliderField
            value={Math.round(at.distance)}
            log
            min={50}
            max={200000}
            unit="mm"
            onChange={(d) => {
              studio.setOrbit({ distance: d });
              bump();
            }}
            testId="camera-distance"
          />
        </SetRow>
        <SetRow label="Rotation" info="Turns the camera round the point it looks at, degrees. 0: from the front, 90: from the right, 180: from the back.">
          <SliderField
            value={Math.round(at.orbit)}
            min={-180}
            max={180}
            unit="°"
            onChange={(d) => {
              studio.setOrbit({ orbit: d });
              bump();
            }}
            testId="camera-orbit"
          />
        </SetRow>
        <SetRow label="Height" info="The camera's angle above the horizon, degrees. 0: level with the point it looks at, 89: from straight above, below 0: looking up.">
          <SliderField
            value={Math.round(at.incline)}
            min={-89}
            max={89}
            unit="°"
            onChange={(d) => {
              studio.setOrbit({ incline: d });
              bump();
            }}
            testId="camera-incline"
          />
        </SetRow>
        <SetRow label="Twist" info="Tilts the horizon about the view direction, degrees.">
          <SliderField
            value={roll}
            min={-180}
            max={180}
            unit="°"
            onChange={(d) => {
              studio.setTwist(d);
              bump();
            }}
            testId="camera-twist"
          />
        </SetRow>
        <SetRow label="Standard view" info="Look at the same point from the front, back, sides, top or a three-quarter angle, at the same distance.">
          <Select<string>
            value=""
            options={[{ value: '', label: 'Choose…' }, ...VIEWS.map((x) => ({ value: x.id, label: x.label }))]}
            onChange={(id) => {
              const x = VIEWS.find((y) => y.id === id);
              if (x) {
                studio.setOrbit({ orbit: x.orbit, incline: x.incline });
                bump();
              }
            }}
            testId="camera-standard"
          />
        </SetRow>

        <label className="sub-label">Lens</label>
        <SetRow label="Focal length" info="As on a full-frame camera. As a photographer does, the subject keeps its size and the camera steps in or back: 24 mm stands close (strong perspective), 85 mm and up stands back (flat, as product shots often are).">
          <SliderField
            value={Math.round(lensOfFov(fov))}
            log
            min={12}
            max={300}
            unit="mm"
            onChange={(mm) => {
              studio.setLensKeepFraming(mm);
              bump();
            }}
            testId="camera-lens"
          />
        </SetRow>
        <SetRow label="Depth of field" info="Blur in front of and behind the point in focus, as a real lens does. Shown in the full-quality view (hold still a moment) and in Render.">
          <Toggle checked={!!dof} onChange={(on) => studio.setDof(on ? dofNow : null)} label="" testId="camera-dof" />
        </SetRow>
        {/* Always shown, greyed while depth of field is off (Guy, session 49: nothing jumps). */}
        <div className={dof ? undefined : 'is-off'}>
            <SetRow label="Focus point" info="Where it's sharp: the distance from the camera (mm). Auto: the point the view turns about. Or press the target and click a part in the view.">
              <div className="one-row dof-focus">
                <SliderField
                  value={dofNow.focus ?? 50}
                  log
                  min={50}
                  max={20000}
                  unit={dofNow.focus === null ? 'auto' : undefined}
                  after={
                    dofNow.focus !== null ? (
                      <button className="link-btn small" title="Back to auto: sharp at the point the view turns about" onClick={() => studio.setDof({ ...dofNow, focus: null })} data-testid="camera-focus-auto">
                        auto
                      </button>
                    ) : undefined
                  }
                  onChange={(x) => studio.setDof({ ...dofNow, focus: Math.round(x) })}
                  testId="camera-focus"
                />
                <button className={`icon-btn${focusPick ? ' on' : ''}`} title="Click a part in the view to focus on it" onClick={() => useStudio.setState({ focusPick: !focusPick })} data-testid="camera-focus-pick">
                  <Crosshair size={13} />
                </button>
              </div>
            </SetRow>
            <SetRow label="f-stop" info="The lens opening. Low (f/1.4): very shallow, strong blur. High (f/16): nearly all sharp.">
              <SliderField value={dofNow.fstop} log min={1} max={22} digits={1} unit="f/" onChange={(x) => studio.setDof({ ...dofNow, fstop: x })} testId="camera-fstop" />
            </SetRow>
        </div>
        {locked && <p className="muted small">Locked: unlock it in the list to move or change it.</p>}
      </div>
      {menu && (
        <ContextMenu at={menu.at} onClose={() => setMenu(null)} width={180} testId="camera-row-menu">
          <button
            role="menuitem"
            onClick={() => {
              setMenu(null);
              studio.duplicateCamera(menu.id);
            }}
            title="A copy of this camera, after it in the list, looked through"
            data-testid="crm-duplicate"
          >
            <span>Duplicate</span>
          </button>
          <button
            role="menuitem"
            onClick={() => {
              setMenu(null);
              rename(menu.id, menu.name);
            }}
            title="Rename this camera (or double-click its name)"
            data-testid="crm-rename"
          >
            <span>Rename</span>
          </button>
          <div className="menu-sep" />
          <button
            role="menuitem"
            onClick={() => {
              setMenu(null);
              setAsking({ id: menu.id, name: menu.name });
            }}
            data-testid="crm-delete"
          >
            <span>Delete</span>
          </button>
        </ContextMenu>
      )}
      {asking && (
        <ConfirmDelete
          title="Delete this camera?"
          text={`“${asking.name}” is removed from this file. Save the file to make it permanent.`}
          button="Delete camera"
          onYes={() => studio.removeCamera(asking.id)}
          onClose={() => setAsking(null)}
        />
      )}
    </div>
  );
}

/** Environment tab (session 39, Guy): the saved environments, then the
 *  settings in titled sections: Lighting (HDRI, turn, height, brightness,
 *  light edges, warmth), Background (what shows, blur), Ground (floor and
 *  shadows, reflections, shadow softness and colour). */
function EnvironmentTab() {
  const floor = useStudio((s) => s.floor);
  const softness = useApp((s) => s.position.softness);
  const reflect = useRender((s) => s.reflect);
  const reflectAmount = useRender((s) => s.reflectAmount ?? 0.5);
  const shadowColour = useStudio((s) => s.shadowColour);
  const envs = useStudio((s) => s.environments);
  const envId = useStudio((s) => s.envId);
  const envChanged = useStudio((s) => s.envChanged);
  const [asking, setAsking] = useState<{ id: string; name: string } | null>(null);
  return (
    <div className="studio-block" data-testid="studio-environment">
      <StudioList
        title="Environments"
        titleBlock
        addLabel="Environment"
        addTitle="Keep the lighting, background and ground below as an environment"
        empty="None saved: the settings below are used as they are. + Environment keeps them, to switch between later (e.g. day and night)."
        items={envs}
        picked={envId}
        icon={<SunMedium size={13} />}
        onAdd={() => studio.addEnvironment()}
        onPick={(id) => studio.pickEnvironment(id)}
        onRename={(id, name) => studio.renameEnvironment(id, name)}
        onRemove={(id, name) => setAsking({ id, name })}
        changed={envChanged}
        onSave={(id) => studio.updateEnvironment(id)}
        onSaveAs={() => studio.addEnvironment(`${envs.find((e) => e.id === envId)?.name ?? 'Environment'} copy`)}
        onRevert={(id) => studio.revertEnvironment(id)}
        testId="environments"
      />
      <RenderSection show="studio">
        <label className="sub-label">Ground</label>
        <Toggle checked={floor} onChange={(b) => studio.setFloor(b)} label="Floor and shadows" testId="scene-floor" />
        <div className={floor ? undefined : 'is-off'}>
          <SetRow label="Reflections" info="The floor reflecting the pieces in Render: 0 none … 100 near mirror (polished concrete, glossy studio floor).">
            <SliderField
              value={Math.round((reflect ? reflectAmount : 0) * 100)}
              onChange={(v) => useRender.getState().set({ reflect: v > 0, reflectAmount: v / 100 })}
              testId="scene-reflect"
            />
          </SetRow>
        </div>
        {/* Softens every shadow (the items' too, session 47), so not greyed with the floor off. */}
        <SetRow label="Shadow softness" info="0: crisp … 100: as under a big soft studio light. The floor's shadow and the shadows on the items (Lighting → Shadows). Sharp where a form touches the ground either way.">
          <SliderField value={Math.round(softness * 100)} onChange={(v) => useApp.getState().setPosition({ softness: v / 100 })} testId="scene-shadow-softness" />
        </SetRow>
        <div className={floor ? undefined : 'is-off'}>
          <SetRow label="Shadow colour" info="The colour shadows on the floor fade to. Black is as a real studio shows them.">
            <div className="colour-field">
              <button className="icon-btn colour-reset" disabled={shadowColour === SHADOW_BLACK} onClick={() => studio.setShadowColour(SHADOW_BLACK)} title="Back to black" aria-label="Reset shadow colour to black" data-testid="scene-shadow-colour-reset">
                <RotateCcw size={16} />
              </button>
              <ColorSwatch value={shadowColour} onChange={(c) => studio.setShadowColour(c)} title="Shadow colour: click to change" testId="scene-shadow-colour" />
            </div>
          </SetRow>
        </div>
      </RenderSection>
      {asking && (
        <ConfirmDelete
          title="Delete this environment?"
          text={`“${asking.name}” is removed from this file. The lighting on screen stays as it is. Save the file to make it permanent.`}
          button="Delete environment"
          onYes={() => studio.removeEnvironment(asking.id)}
          onClose={() => setAsking(null)}
        />
      )}
    </div>
  );
}

/** One of the Studio tab's lists (Environments, Cameras): click to use,
 *  double-click to rename, the picked one in blue, as the scene tree. */
function StudioList(props: {
  title: string;
  /** The block's heading (Studio tab), not a small label. */
  titleBlock?: boolean;
  addLabel: string;
  addTitle: string;
  empty: string;
  items: { id: string; name: string }[];
  picked: string | null;
  icon: ReactNode;
  onAdd: () => void;
  onPick: (id: string) => void;
  onRename: (id: string, name: string) => void;
  onRemove: (id: string, name: string) => void;
  /** s76 (Guy): the picked one was changed on screen: a dot, and Save / Save as new / Revert on its row. */
  changed?: boolean;
  onSave?: (id: string) => void;
  onSaveAs?: () => void;
  onRevert?: (id: string) => void;
  testId: string;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  return (
    <div className="studio-list" data-testid={props.testId}>
      <div className="studio-list-head">
        {props.titleBlock ? <h3 className="studio-block-title">{props.title}</h3> : <label className="sub-label">{props.title}</label>}
        <button className="icon-btn" onClick={props.onAdd} title={props.addTitle} data-testid={`${props.testId}-add`}>
          <Plus size={14} />
          <span className="icon-btn-label">{props.addLabel}</span>
        </button>
      </div>
      {props.items.length === 0 && <p className="muted small">{props.empty}</p>}
      {props.items.length > 0 && (
        <SizedList id={`${props.testId}-list`} picked={props.picked ?? ''} rows={3}>
          <div className="scene-tree studio-tree">
            {props.items.map((c) => (
              <div key={c.id} className={`tree-row studio-row${c.id === props.picked ? ' on' : ''}`} onClick={() => props.onPick(c.id)} title="Use this" data-testid={`${props.testId}-row`}>
                <span />
                <span />
                <span className="name">
                  {props.icon}
                  {editing === c.id ? (
                    <input
                      className="tree-input"
                      value={name}
                      autoFocus
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => setName(e.target.value)}
                      onBlur={() => {
                        setEditing(null);
                        if (name.trim() && name !== c.name) props.onRename(c.id, name.trim());
                      }}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                        if (e.key === 'Escape') setEditing(null);
                      }}
                    />
                  ) : (
                    <span
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setName(c.name);
                        setEditing(c.id);
                      }}
                      title="Double-click to rename"
                    >
                      {c.name}
                      {c.id === props.picked && props.changed && <span className="cam-changed" title="Changed since it was saved" data-testid={`${props.testId}-changed`} />}
                    </span>
                  )}
                </span>
                <span />
                <span className="acts cam-acts" onClick={(e) => e.stopPropagation()}>
                  {c.id === props.picked && props.changed && (
                    <>
                      {props.onSave && (
                        <button className="icon-btn cam-save" title="Save the changes to this one" onClick={() => props.onSave!(c.id)} data-testid={`${props.testId}-save`}>
                          <Save size={13} />
                        </button>
                      )}
                      {props.onSaveAs && (
                        <button className="icon-btn" title="Save as new: keep this one as it was, the changes as a new one" onClick={() => props.onSaveAs!()} data-testid={`${props.testId}-save-as`}>
                          <CopyPlus size={13} />
                        </button>
                      )}
                      {props.onRevert && (
                        <button className="icon-btn" title="Revert: back to this one as saved" onClick={() => props.onRevert!(c.id)} data-testid={`${props.testId}-revert`}>
                          <RotateCcw size={13} />
                        </button>
                      )}
                    </>
                  )}
                  <button className="icon-btn" title="Delete" onClick={() => props.onRemove(c.id, c.name)}>
                    <Trash2 size={12} />
                  </button>
                </span>
              </div>
            ))}
          </div>
        </SizedList>
      )}
    </div>
  );
}

/** The same delete question as everywhere else. */
function ConfirmDelete({ title, text, button, onYes, onClose }: { title: string; text: string; button: string; onYes: () => void; onClose: () => void }) {
  return (
    <div className="dialog-backdrop dim ov-ask" onPointerDown={onClose} onClick={(e) => e.stopPropagation()}>
      <div className="dialog ask" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <h3>{title}</h3>
        <p className="muted small">{text}</p>
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={onClose} autoFocus>
            Cancel
          </button>
          <button
            type="button"
            className="btn danger"
            onClick={() => {
              onYes();
              onClose();
            }}
          >
            {button}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Top-left of the view in Scenes: what the view (and Render) uses:
 *  scene · environment · camera, each one switchable here. */
export function SceneViewLabel() {
  const list = useScenes((s) => s.scenes);
  const activeId = useScenes((s) => s.activeId);
  const envs = useStudio((s) => s.environments);
  const envId = useStudio((s) => s.envId);
  const cams = useStudio((s) => s.cameras);
  const camId = useStudio((s) => s.cameraId);
  if (!list.length) return <span className="viewbar-title">No scene</span>;
  return (
    <span className="viewbar-title view-picks">
      <select value={activeId ?? ''} onChange={(e) => scenes.open(e.target.value)} title="Scene" data-testid="pick-scene">
        {list.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      {envs.length > 0 && (
        <>
          <span className="dot">·</span>
          <select value={envId ?? ''} onChange={(e) => e.target.value && studio.pickEnvironment(e.target.value)} title="Environment" data-testid="pick-env">
            {!envId && <option value="">Unsaved lighting</option>}
            {envs.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </>
      )}
      {cams.length > 0 && (
        <>
          <span className="dot">·</span>
          <select value={camId ?? ''} onChange={(e) => e.target.value && studio.pickCamera(e.target.value)} title="Camera" data-testid="pick-camera">
            {!camId && <option value="">Free camera</option>}
            {cams.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </>
      )}
    </span>
  );
}


// ── Scene tab ───────────────────────────────────────────────────────────

function SceneTab() {
  const list = useScenes((s) => s.scenes);
  const activeId = useScenes((s) => s.activeId);
  const selected = useScenes((s) => s.selected);
  const picked = useScenes((s) => s.picked);
  const forms = useLibrary((s) => s.snapshots);
  const [deleting, setDeleting] = useState<SimScene | null>(null);
  const [picking, setPicking] = useState(false);
  const active = list.find((s) => s.id === activeId) ?? null;
  const item = active?.items.find((p) => p.id === selected) ?? null;
  const piece = useScenes((s) => s.piece);
  // Ctrl+G groups what's picked, Ctrl+Shift+G takes the picked group apart.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'g') return;
      const t = e.target as HTMLElement;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;
      const st = useScenes.getState();
      e.preventDefault();
      if (e.shiftKey) {
        if (st.selected) scenes.ungroup(st.selected);
      } else if (st.picked.length > 1) scenes.groupItems(st.picked);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const formOf = useMemo(() => {
    const byId = new Map(forms.map((f) => [f.id, f]));
    return (it: SceneItem) => (it.formId ? byId.get(it.formId) : undefined);
  }, [forms]);
  const modelList = useModels((s) => s.models);

  return (
    <section className="grow scene-tab">
      <div className="tree-tools">
        <button className="icon-btn" onClick={() => scenes.create()} title="Start a new, empty scene" data-testid="scene-new">
          <Plus size={14} />
          <span className="icon-btn-label">Scene</span>
        </button>
        <button className="icon-btn" onClick={() => setPicking(true)} title="Add a form to the open scene (into the picked group, if one is picked)" data-testid="scene-add-form">
          <Plus size={14} />
          <span className="icon-btn-label">Form</span>
        </button>
        <button className="icon-btn" onClick={() => void addModels()} title={`Bring a CAD model into the scene (${MODEL_FORMATS.map((f) => f.toUpperCase()).join(', ')}): mounts, walls, stems, a building…`} data-testid="scene-add-model">
          <Plus size={14} />
          <span className="icon-btn-label">Model</span>
        </button>
        <span className="tools-gap" />
        <button className="icon-btn" onClick={() => void importSceneFiles()} title={`Bring in a scene saved as ${SCENE_EXT}, with its forms`} data-testid="scene-import">
          <FileInput size={14} />
          <span className="icon-btn-label">Import</span>
        </button>
      </div>

      {list.length === 0 ? (
        <p className="muted small">No scenes yet. Press + Scene or + Form to start one, or Import a scene.</p>
      ) : (
        <SceneTree list={list} activeId={activeId} selected={selected} picked={picked} formOf={formOf} models={modelList} onDelete={setDeleting} />
      )}

      {picked.length > 1 && (
        <div className="group-bar" data-testid="group-bar">
          <span>{picked.length} picked</span>
          <button className="snap-btn" onClick={() => scenes.groupItems(picked)} title="Hang them from a new group, so they move together (Ctrl+G)" data-testid="group-items">
            <FolderPlus size={12} /> Group
          </button>
        </div>
      )}
      {item && active && piece !== null && item.kind === 'form' && <PiecePlace item={item} piece={piece} form={formOf(item)} />}
      {item && active && item.endless && <EndlessEdit item={item} />}
      {item && active && !item.endless && (piece === null || item.kind !== 'form') && <ItemPlace item={item} form={formOf(item)} model={item.modelId ? modelList.find((m) => m.id === item.modelId) : undefined} />}
      {!item && active && active.items.length > 0 && <p className="muted small tree-hint">Click an item (here or in the view) to place it and pick its material. Ctrl or Shift-click to pick several, then Group.</p>}
      {deleting && <DeleteSceneDialog scene={deleting} onClose={() => setDeleting(null)} />}
      {picking && <FormPicker onClose={() => setPicking(false)} />}
    </section>
  );
}

const DRAG = 'application/x-simflate-item';

/** The Scene tree, one flat list of rows (session 38): only the rows on screen
 *  are built, so thousands of items scroll smoothly, and the scene and groups
 *  you're inside stay at the top as a path (Guy). Every row is ROW px high. */
const ROW = 28;
const STICK = 30;
const SPARE = 12;

type TreeRow =
  | { t: 'scene'; key: string; sc: SimScene; active: boolean; path: number[] }
  | { t: 'item'; key: string; item: SceneItem; depth: number; hasKids: boolean; open: boolean; nKids: number; path: number[]; g?: Guide[] }
  | { t: 'piece'; key: string; itemId: string; i: number; depth: number; path: number[]; linked: boolean; name?: string; g?: Guide[] }
  | { t: 'label'; key: string; itemId: string; label: SceneLabel; depth: number; path: number[]; g?: Guide[] }
  | { t: 'empty'; key: string; path: number[] };

/** One level's guide on a row (s72, Guy: where a group ends must show):
 *  0 nothing, 1 a line passing by, 2 ├ a child with more after it, 3 └ the last child. */
type Guide = 0 | 1 | 2 | 3;

/** Each row's guides, from the bottom up: a level's line runs on only while
 *  more of that group's rows follow, and its last row ends in └. */
function setGuides(rows: TreeRow[], from: number) {
  const seen: boolean[] = [];
  for (let i = rows.length - 1; i >= from; i--) {
    const r = rows[i];
    if (r.t !== 'item' && r.t !== 'piece' && r.t !== 'label') continue;
    const d = r.depth;
    const g: Guide[] = [];
    for (let k = 0; k < d - 1; k++) g.push(seen[k + 1] ? 1 : 0);
    g.push(seen[d] ? 2 : 3);
    r.g = g;
    seen[d] = true;
    seen.length = d + 1;
  }
}

/** A row's guides, one 14 px column a level. */
function Guides({ g, depth }: { g?: Guide[]; depth: number }) {
  if (!g) return <span className="indent" style={{ width: depth * 14 }} />;
  return (
    <span className="guides">
      {g.map((k, i) => (
        <span key={i} className={`gd g${k}`} />
      ))}
    </span>
  );
}

function treeRows(list: SimScene[], activeId: string | null, formOf: (it: SceneItem) => Snapshot | undefined): TreeRow[] {
  const rows: TreeRow[] = [];
  for (const sc of list) {
    const active = sc.id === activeId;
    const si = rows.length;
    rows.push({ t: 'scene', key: sc.id, sc, active, path: [] });
    if (!active) continue;
    if (!sc.items.length) {
      rows.push({ t: 'empty', key: `${sc.id}-empty`, path: [si] });
      continue;
    }
    const kids = new Map<string | null, SceneItem[]>();
    for (const it of sc.items) {
      const k = kids.get(it.parentId);
      if (k) k.push(it);
      else kids.set(it.parentId, [it]);
    }
    const walk = (parent: string | null, depth: number, path: number[]) => {
      for (const item of kids.get(parent) ?? []) {
        const form = formOf(item);
        const children = kids.get(item.id) ?? [];
        // A form's pieces, or a CAD model's parts (bodies, named from the file).
        const partNames = item.kind === 'model' && item.modelId && item.modelPart === undefined ? modelParts(item.modelId) : [];
        const pieces = item.kind === 'form' && form && item.formPiece === undefined && formPieceCount(form) > 1 ? formPieceCount(form) : partNames.length > 1 ? partNames.length : 0;
        // Its labels: parts of it too (session 42, Guy), each dressed on its own.
        const labels = item.kind === 'group' ? [] : (item.labels ?? []);
        const hasKids = children.length > 0 || pieces > 0 || labels.length > 0;
        // Groups open by default; a form's piece list starts folded.
        const open = item.kind === 'group' ? !item.collapsed : item.collapsed === false;
        const idx = rows.length;
        rows.push({ t: 'item', key: item.id, item, depth, hasKids, open, nKids: children.length, path });
        if (hasKids && open) {
          const inner = [...path, idx];
          walk(item.id, depth + 1, inner);
          for (let i = 0; i < pieces; i++) rows.push({ t: 'piece', key: `${item.id}-p${i}`, itemId: item.id, i, depth: depth + 1, path: inner, linked: !!item.pieces?.[i]?.matLink, name: partNames[i] });
          for (const l of labels) rows.push({ t: 'label', key: `${item.id}-l${l.id}`, itemId: item.id, label: l, depth: depth + 1, path: inner });
        }
      }
    };
    // Session 48 (Guy): everything in a scene sits one step in from the scene row.
    walk(null, 1, [si]);
    setGuides(rows, si + 1);
  }
  return rows;
}

function itemName(item: SceneItem, form: Snapshot | undefined, model: SimModel | undefined): string {
  return item.name || form?.name || model?.name || (item.kind === 'group' ? 'Group' : item.kind === 'model' ? 'Missing model' : 'Missing form');
}

function SceneTree({ list, activeId, selected, picked, formOf, models: modelList, onDelete }: { list: SimScene[]; activeId: string | null; selected: string | null; picked: string[]; formOf: (it: SceneItem) => Snapshot | undefined; models: SimModel[]; onDelete: (sc: SimScene) => void }) {
  const piece = useScenes((s) => s.piece);
  const label = useScenes((s) => s.label);
  const modelsRead = useModels((s) => s.version);
  const rows = useMemo(() => treeRows(list, activeId, formOf), [list, activeId, formOf, modelsRead]);
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 600 });
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    let raf = 0;
    const read = () => {
      raf = 0;
      setView((v) => (v.top === el.scrollTop && v.height === el.clientHeight ? v : { top: el.scrollTop, height: el.clientHeight }));
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver(read);
    ro.observe(el);
    read();
    return () => {
      el.removeEventListener('scroll', onScroll);
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);
  // An item picked in the view: scroll its row into sight.
  useEffect(() => {
    const el = box.current;
    if (!el || !selected) return;
    const i = rows.findIndex((r) => r.t === 'item' && r.item.id === selected);
    if (i < 0) return;
    const y = i * ROW;
    if (y < el.scrollTop + STICK) el.scrollTop = Math.max(0, y - STICK);
    else if (y + ROW > el.scrollTop + el.clientHeight) el.scrollTop = y + ROW - el.clientHeight;
  }, [selected]); // eslint-disable-line react-hooks/exhaustive-deps

  const first = Math.max(0, Math.floor(view.top / ROW) - SPARE);
  const last = Math.min(rows.length, Math.ceil((view.top + view.height) / ROW) + SPARE);

  // The path: the headings above the first row under the path row, whose own rows have scrolled off.
  const under = Math.min(rows.length - 1, Math.floor((view.top + STICK - 1) / ROW));
  const r = rows[under];
  let chain: number[] = [];
  if (r && view.top > 0) {
    chain = r.t === 'item' && r.hasKids && r.open ? [...r.path, under] : r.t === 'scene' && r.active ? [under] : r.path;
    chain = chain.filter((h) => h * ROW < view.top);
  }
  const lastHead = chain[chain.length - 1];
  const above = lastHead === undefined ? 0 : Math.max(0, under - lastHead - 1);
  const goTo = (i: number) => box.current?.scrollTo({ top: i * ROW, behavior: 'smooth' });
  const headName = (i: number) => {
    const h = rows[i];
    if (h.t === 'scene') return h.sc.name;
    if (h.t === 'item') return itemName(h.item, formOf(h.item), h.item.modelId ? modelList.find((m) => m.id === h.item.modelId) : undefined);
    return '';
  };

  return (
    <div className="scene-tree" role="tree" data-testid="scene-tree" ref={box}>
      <div className={`tree-stick${chain.length ? ' on' : ''}`} data-testid="tree-path" aria-hidden={!chain.length}>
        <div className="tree-crumbs">
          {chain.map((h, k) => (
            <span key={h} className="tree-crumb-wrap">
              {k > 0 && <ChevronRight size={11} className="tree-crumb-sep" />}
              <button className={`tree-crumb${rows[h].t === 'scene' ? ' scene' : ''}`} onClick={() => goTo(h)} title={`Scroll up to ${headName(h)}`}>
                {rows[h].t === 'scene' ? <Clapperboard size={12} /> : null}
                <span>{headName(h)}</span>
              </button>
            </span>
          ))}
        </div>
        {above > 0 && (
          <button className="tree-above" onClick={() => lastHead !== undefined && goTo(lastHead)} title={`${above} more ${above === 1 ? 'row' : 'rows'} above in ${lastHead !== undefined ? headName(lastHead) : ''}: click to see them`} data-testid="tree-above">
            ↑ {above}
          </button>
        )}
      </div>
      <div style={{ height: first * ROW }} />
      {rows.slice(first, last).map((row) =>
        row.t === 'scene' ? (
          <SceneHead key={row.key} scene={row.sc} active={row.active} onDelete={() => onDelete(row.sc)} />
        ) : row.t === 'item' ? (
          <ItemRow key={row.key} row={row} selected={selected} picked={picked} form={formOf(row.item)} />
        ) : row.t === 'piece' ? (
          <div
            key={row.key}
            className={`tree-row piece${row.itemId === selected && row.i === piece ? ' on' : ''}`}
            onClick={() => scenes.selectPiece(row.itemId, row.itemId === selected && row.i === piece ? null : row.i)}
            onContextMenu={(e) => {
              e.preventDefault();
              openMaterialMenu(e.clientX, e.clientY, { itemId: row.itemId, piece: row.i });
            }}
            title="A piece of this form: click to move it inside the form and give it its own material and weld line (or double-click it in the view)"
            data-testid="scene-piece"
          >
            <span />
            <span />
            <span className="name">
              <Guides g={row.g} depth={row.depth} />
              <span>{row.name ?? `Piece ${row.i + 1}`}</span>
            </span>
            <span className="badge">{row.linked && <Link2 size={11} aria-label="Material linked" />}</span>
            <span />
          </div>
        ) : row.t === 'label' ? (
          <div
            key={row.key}
            className={`tree-row piece label${row.itemId === selected && row.label.id === label ? ' on' : ''}${row.label.hidden ? ' hidden' : ''}`}
            onClick={() => scenes.selectLabel(row.itemId, row.itemId === selected && row.label.id === label ? null : row.label.id)}
            title="A label on this part: click to give it its own material (the Materials panel dresses it) and to move it; click the part again to go back"
            data-testid="scene-label"
          >
            <span />
            <span />
            <span className="name">
              <Guides g={row.g} depth={row.depth} />
              <Tag size={11} className="tree-label-icon" />
              <span>{row.label.name || 'Label'}</span>
            </span>
            <span className="badge" />
            <span />
          </div>
        ) : (
          <p key={row.key} className="muted small tree-empty">
            Empty. Press + Form to add one.
          </p>
        ),
      )}
      <div style={{ height: (rows.length - last) * ROW }} />
    </div>
  );
}

/** The scene row Shift-click picks from. */
let sceneAnchor: string | null = null;

function SceneHead({ scene, active, onDelete }: { scene: SimScene; active: boolean; onDelete: () => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(scene.name);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const picked = useScenes((s) => (s.scenePicks ?? []).includes(scene.id));
  // Session 48 (Guy: like Photoshop's layers): Ctrl-click adds a scene row to
  // the pick, Shift-click picks the run from the last one; right-click then merges them.
  const click = (e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => {
    const st = useScenes.getState();
    const now = st.scenePicks ?? [];
    if (e.ctrlKey || e.metaKey) {
      const base = now.length ? now : st.activeId ? [st.activeId] : [];
      useScenes.setState({ scenePicks: base.includes(scene.id) ? base.filter((x) => x !== scene.id) : [...base, scene.id] });
      sceneAnchor = scene.id;
      return;
    }
    if (e.shiftKey) {
      const ids = st.scenes.map((x) => x.id);
      const a = ids.indexOf(sceneAnchor ?? st.activeId ?? scene.id);
      const b = ids.indexOf(scene.id);
      useScenes.setState({ scenePicks: ids.slice(Math.min(a, b), Math.max(a, b) + 1) });
      return;
    }
    sceneAnchor = scene.id;
    if (now.length) useScenes.setState({ scenePicks: [] });
    scenes.open(scene.id);
  };
  return (
    <div
      className={`tree-head${active ? ' on' : ''}${picked ? ' picked' : ''}`}
      onClick={click}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenuAt({ x: e.clientX, y: e.clientY });
      }}
      onDragOver={(e) => active && e.preventDefault()}
      onDrop={(e) => {
        const id = e.dataTransfer.getData(DRAG);
        if (id && active) scenes.reparentKeep(id, null);
      }}
      data-testid="scene-row"
      title={`${active ? 'The open scene. Drop an item here to bring it to the top level.' : 'Open this scene.'} Ctrl or Shift-click to pick several scenes, then right-click to merge them.`}
      aria-current={active || undefined}
    >
      <span className="caret">{active ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</span>
      <span />
      {editing ? (
        <input
          className="tree-input"
          value={name}
          autoFocus
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => {
            setEditing(false);
            if (name.trim() && name !== scene.name) scenes.rename(scene.id, name.trim());
          }}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') {
              setName(scene.name);
              setEditing(false);
            }
          }}
        />
      ) : (
        <span
          className="layer-name"
          onDoubleClick={(e) => {
            e.stopPropagation();
            setName(scene.name);
            setEditing(true);
          }}
          title="Double-click to rename"
        >
          <Clapperboard size={13} />
          {scene.name} <span className="count">{scene.items.length}</span>
        </span>
      )}
      <span />
      <span className="acts" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn" title={`Save this scene and its forms as its own file (${SCENE_EXT})`} onClick={() => void exportScene(scene)} data-testid="scene-export">
          <Download size={12} />
        </button>
        <button className="icon-btn" title="Duplicate this scene" onClick={() => scenes.duplicate(scene.id)}>
          <Copy size={12} />
        </button>
        <button className="icon-btn" title="Delete this scene from the file" onClick={onDelete} data-testid="scene-delete">
          <Trash2 size={12} />
        </button>
      </span>
      {menuAt && (
        <SceneRowMenu
          scene={scene}
          at={menuAt}
          onClose={() => setMenuAt(null)}
          onRename={() => {
            setName(scene.name);
            setEditing(true);
          }}
          onDelete={onDelete}
        />
      )}
    </div>
  );
}

function ItemRow({ row, selected, picked, form }: { row: Extract<TreeRow, { t: 'item' }>; selected: string | null; picked: string[]; form: Snapshot | undefined }) {
  const { item, depth, hasKids, open, nKids } = row;
  const [over, setOver] = useState(false);
  const model = useModels((s) => (item.modelId ? s.models.find((m) => m.id === item.modelId) : undefined));
  const name = itemName(item, form, model);
  const pct = Math.round((item.scale || 1) * 100);
  return (
    <div
      className={`tree-row${picked.includes(item.id) ? ' on' : ''}${item.hidden ? ' hidden' : ''}${over ? ' drop-into' : ''}${(item.kind === 'form' && !form) || (item.kind === 'model' && !model) ? ' missing' : ''}`}
      onClick={(e) => {
        const add = e.ctrlKey || e.shiftKey || e.metaKey;
        scenes.select(!add && item.id === selected && picked.length === 1 ? null : item.id, add);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        // The Endless sky and ground have their own settings below, not a material.
        if (!item.endlessPart) openMaterialMenu(e.clientX, e.clientY, { itemId: item.id, piece: null });
      }}
      // The Endless group stays where it is (s76).
      draggable={!item.endless}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData(DRAG, item.id);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.stopPropagation();
        setOver(false);
        const id = e.dataTransfer.getData(DRAG);
        if (id && id !== item.id) scenes.reparentKeep(id, item.id);
      }}
      role="treeitem"
      aria-selected={item.id === selected}
      aria-expanded={hasKids ? open : undefined}
      data-testid="scene-item"
      title="Click to pick; Ctrl or Shift-click to pick several, then Group. Drag onto another item to hang it there."
    >
      <button
        className="caret"
        onClick={(e) => {
          e.stopPropagation();
          if (!hasKids) return;
          if (item.kind === 'group') scenes.toggleCollapsed(item.id);
          else scenes.updatePart(item.id, { collapsed: open ? undefined : false });
        }}
        title={hasKids ? (open ? 'Collapse' : 'Expand') : undefined}
      >
        {hasKids ? open ? <ChevronDown size={12} /> : <ChevronRight size={12} /> : null}
      </button>
      {item.endlessPart === 'sky' ? (
        <span className="eye" />
      ) : (
        <button
          className={`eye${item.hidden ? ' off' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            scenes.updatePart(item.id, { hidden: item.hidden ? undefined : true });
          }}
          title={item.hidden ? 'Show in the view' : 'Hide in the view and the picture'}
        >
          {item.hidden ? <EyeOff size={13} /> : <Eye size={13} />}
        </button>
      )}
      <span className="name" title={name}>
        <Guides g={row.g} depth={depth} />
        {item.endlessPart === 'sky' ? <SunMedium size={13} /> : item.kind === 'group' ? <FolderPlus size={13} /> : item.kind === 'model' ? <Box size={13} /> : <FormIcon size={13} strokeWidth={1.6} />}
        <span>{name}</span>
        {item.matLink && <Link2 size={11} className="mat-link" aria-label="Material linked" />}
      </span>
      <span className="badge" title={pct !== 100 ? 'Not at true size' : undefined}>
        {pct !== 100 ? `${pct}%` : ''}
      </span>
      <span className="acts" onClick={(e) => e.stopPropagation()}>
        {item.endless ? (
          <span className="icon-btn endless-lock" title="Part of the Endless background: it goes when the background changes">
            <Lock size={12} />
          </span>
        ) : (
          <button className="icon-btn" title={nKids ? 'Take this and everything hanging from it out of the scene' : 'Take this out of the scene (the form stays in the file)'} onClick={() => scenes.removePart(item.id)}>
            <Trash2 size={12} />
          </button>
        )}
      </span>
    </div>
  );
}

/** One piece of a form, picked in the tree or by double-clicking it (session
 *  41, Guy: a form of many pieces works like a CAD group). Its place inside
 *  the form, from where it was inflated: moved (mm, the form's own axes),
 *  turned and sized about its own middle. Its material is picked on the left. */
function PiecePlace({ item, piece, form }: { item: SceneItem; piece: number; form?: Snapshot }) {
  const pl = item.pieces?.[piece]?.place ?? PIECE_HOME;
  const set = (patch: Partial<typeof pl>) => scenes.setPiecePlace(item.id, piece, { ...pl, ...patch });
  const tips = 'Drag the arrows and rings to move this piece inside its form; the form moves with everything in it. Keys: G move, R turn, S size, then X / Y / Z. Its material is picked on the left and is its own.';
  return (
    <div className="item-place" data-testid="piece-place">
      <div className="ip-head">
        <span className="ip-title" title={form?.name ?? ''}>
          Piece {piece + 1} <em className="muted">of {form?.name ?? 'form'}</em>
        </span>
        <InfoTip text={tips} />
        <button className="icon-btn" onClick={() => scenes.setPiecePlace(item.id, piece, null)} title="Back where it was inflated" aria-label="Back in place" data-testid="piece-reset">
          <RotateCcw size={13} />
        </button>
      </div>
      <div className="ip-sec">
        <h4>
          Moved <em>mm</em>
        </h4>
        <div className="ip-xyz">
          <NumField label="X" value={pl.x} unit="" digits={0} onCommit={(v) => set({ x: v })} />
          <NumField label="Y" value={pl.y} unit="" digits={0} onCommit={(v) => set({ y: v })} />
          <NumField label="Z" value={pl.z} unit="" digits={0} onCommit={(v) => set({ z: v })} />
        </div>
      </div>
      <div className="ip-sec">
        <h4>
          Rotation <em>°</em>
        </h4>
        <div className="ip-xyz">
          <NumField label="X" value={pl.rx} unit="" digits={0} onCommit={(v) => set({ rx: v })} />
          <NumField label="Y" value={pl.ry} unit="" digits={0} onCommit={(v) => set({ ry: v })} />
          <NumField label="Z" value={pl.rz} unit="" digits={0} onCommit={(v) => set({ rz: v })} />
        </div>
      </div>
      <div className="ip-sec">
        <h4>
          Size <em>%</em>
        </h4>
        <div className="ip-xyz">
          <NumField label="" value={(pl.scale || 1) * 100} unit="" digits={0} min={1} onCommit={(v) => set({ scale: Math.max(0.01, v / 100) })} title="Even in every direction, about its own middle. 100 % is as inflated." />
        </div>
      </div>
      <button className="ip-btn ip-wide" onClick={() => scenes.selectPiece(item.id, null)} title="Pick the whole form again (its handles move every piece)" data-testid="piece-whole">
        <Box size={13} />
        <span>Whole form</span>
      </button>
    </div>
  );
}

/** The picked item's place (session 39, Guy: laid out properly): how it
 *  lies (Flat / Standing / On a wall, the current one lit), position,
 *  rotation and size in aligned columns under small headings, copy / paste
 *  of the whole place, then the placing buttons in even thirds. The keys
 *  and tips are in the ⓘ, not a paragraph. */
/** An item of the Endless group (s76, Guy): the Sky's brightness, the Ground's tint and
 *  brightness; props only say what they can do. Gone with the dome. */
function EndlessEdit({ item }: { item: SceneItem }) {
  const look = item.endlessLook ?? {};
  const set = (patch: Partial<NonNullable<SceneItem['endlessLook']>>) => scenes.updatePart(item.id, { endlessLook: { ...look, ...patch } });
  return (
    <div className="item-place endless-edit" data-testid="endless-edit">
      {item.endlessPart ? (
        <>
          <SetRow label="Brightness" info={item.endlessPart === 'sky' ? "The dome's picture: darker or brighter, to sit with the lighting. 100: as made." : "The ground's colour: darker or brighter. 100: as made."}>
            <SliderField value={Math.round((look.gain ?? 1) * 100)} min={20} max={200} onChange={(v) => set({ gain: v / 100 })} testId="endless-gain" />
            {look.gain !== undefined && (
              <button className="icon-btn endless-reset" title="Back to as made (100)" onClick={() => set({ gain: undefined })} data-testid="endless-reset">
                <RotateCcw size={13} />
              </button>
            )}
          </SetRow>
          {item.endlessPart === 'ground' && (
            <SetRow label="Tint" info="A colour laid over the ground (e.g. a greener or browner grass). White: as made.">
              <ColorSwatch value={look.tint ?? '#ffffff'} onChange={(c) => set({ tint: c })} title="Ground tint: click to change" testId="endless-tint" />
              {look.tint !== undefined && (
                <button className="icon-btn endless-reset" title="Back to as made (no tint)" onClick={() => set({ tint: undefined })} data-testid="endless-tint-reset">
                  <RotateCcw size={13} />
                </button>
              )}
            </SetRow>
          )}
        </>
      ) : (
        <p className="muted small">Part of the Endless background: hide it with its eye, or right-click for its material. It goes when the background changes.</p>
      )}
    </div>
  );
}

function ItemPlace({ item, form, model }: { item: SceneItem; form?: Snapshot; model?: SimModel }) {
  const set = (patch: Partial<SceneItem>) => scenes.updatePart(item.id, patch);
  const placeClip = useScenes((s) => s.placeClip);
  const floor = useStudio((s) => s.floor);
  const top = !item.parentId;
  const upright = Math.abs(item.rx - 90) < 0.5 && Math.abs(item.ry) < 0.5;
  const lies: PlacePreset | null = Math.abs(item.rx) < 0.5 && Math.abs(item.ry) < 0.5 ? 'flat' : upright ? (floor ? 'standing' : 'wall') : null;
  const presets: { id: PlacePreset; label: string; title: string; icon: ReactNode }[] = [
    { id: 'flat', label: 'Flat', title: 'Lying flat on its back, on the floor', icon: <RectangleHorizontal size={13} /> },
    { id: 'standing', label: 'Standing', title: 'Upright, standing on its lowest edge', icon: <RectangleVertical size={13} /> },
    { id: 'wall', label: 'On a wall', title: 'Upright facing you, as hung on a wall: floor and shadows off', icon: <PanelTop size={13} /> },
  ];
  const tips =
    'Drag the arrows to move and the rings to turn; hold Shift to turn in 15° steps. Keys: G move, R turn, S size, then X / Y / Z for one axis; Delete takes it out.' +
    (item.kind === 'form' ? ' Its material is picked on the left and stays in this scene; the form itself doesn’t change.' : item.kind === 'model' ? ' It keeps the materials it came with until you pick one on the left.' : '');
  const name = item.kind === 'group' ? null : item.kind === 'model' ? (model?.name ?? 'Missing model') : (form?.name ?? 'Missing form');
  return (
    <div className="item-place" data-testid="item-place">
      <div className="ip-head">
        {item.kind === 'group' ? (
          <input className="group-name" value={item.name ?? ''} placeholder="Group name" onChange={(e) => set({ name: e.target.value })} title="Name this group" />
        ) : (
          <span className="ip-title" title={name ?? ''}>
            {name}
          </span>
        )}
        <InfoTip text={tips} />
        <button className="icon-btn" onClick={() => scenes.reset(item.id)} title="Reset: true size, lying flat, no turn" aria-label="Reset" data-testid="place-reset">
          <RotateCcw size={13} />
        </button>
      </div>
      {item.kind === 'model' && model && <ModelFacts model={model} item={item} />}

      {item.kind !== 'group' && (
        <div className="ip-sec">
          <h4>Lies</h4>
          <div className="ip-thirds">
            {presets.map((p) => (
              <button key={p.id} type="button" className={`ip-btn${lies === p.id ? ' on' : ''}`} title={p.title} onClick={() => scenes.preset(item.id, p.id)} data-testid={`place-${p.id}`}>
                {p.icon}
                <span>{p.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="ip-sec">
        <h4>
          Position <em>mm</em>
          <span className="ip-acts">
            <button className="ip-link" onClick={() => scenes.copyPlace(item.id)} title="Copy its place, turn and size" data-testid="place-copy">
              <Copy size={12} /> Copy
            </button>
            <button className="ip-link" onClick={() => scenes.pastePlace()} disabled={!placeClip} title="Paste: put the picked parts at the copied place, turn and size" data-testid="place-paste">
              <ClipboardPaste size={12} /> Paste
            </button>
          </span>
        </h4>
        <div className="ip-xyz">
          <NumField label="X" value={item.x} unit="" digits={0} onCommit={(v) => set({ x: v })} />
          <NumField label="Y" value={item.y} unit="" digits={0} onCommit={(v) => set({ y: v })} />
          <NumField label="Z" value={item.z} unit="" digits={0} onCommit={(v) => set({ z: v })} />
        </div>
      </div>

      <div className="ip-sec">
        <h4>
          Rotation <em>°</em>
        </h4>
        <div className="ip-xyz">
          <NumField label="X" value={item.rx} unit="" digits={0} onCommit={(v) => set({ rx: v })} />
          <NumField label="Y" value={item.ry} unit="" digits={0} onCommit={(v) => set({ ry: v })} />
          <NumField label="Z" value={item.rz} unit="" digits={0} onCommit={(v) => set({ rz: v })} />
        </div>
      </div>

      <div className="ip-sec">
        <h4>
          Size <em>%</em>
        </h4>
        <div className="ip-xyz">
          <NumField label="" value={(item.scale || 1) * 100} unit="" digits={0} min={1} onCommit={(v) => set({ scale: Math.max(0.01, v / 100) })} title="Even in every direction. 100 % is true size." />
          <span className="ip-note">{Math.round((item.scale || 1) * 100) === 100 ? 'True size' : ''}</span>
        </div>
      </div>

      <div className="ip-sec">
        <h4>Place</h4>
        <div className="ip-thirds">
          <button className="ip-btn" onClick={() => scenes.dropToFloor(item.id)} disabled={!top || item.kind === 'group'} title={top ? 'Rest its lowest point on the ground (as KeyShot)' : 'Hanging from another item: it moves with that one'} data-testid="place-ground">
            <ArrowDownToLine size={13} />
            <span>Ground</span>
          </button>
          <button className="ip-btn" onClick={() => void scenes.dropOnto(item.id)} disabled={!top || item.kind === 'group'} title="Snap down: drop it straight down until it rests on what's under it, another part or the floor" data-testid="snap-down">
            <ArrowDownToDot size={13} />
            <span>Snap down</span>
          </button>
          <button className="ip-btn" onClick={() => scenes.centre(item.id)} disabled={!top} title="To the middle of the scene (X and Y to 0), keeping its height" data-testid="place-centre">
            <Crosshair size={13} />
            <span>Centre</span>
          </button>
        </div>
        {(item.kind === 'group' || (item.kind === 'form' && item.formPiece === undefined && formForSplit(item))) && (
          <button className="ip-btn ip-wide" onClick={() => scenes.ungroup(item.id)} title="Take the group apart; everything stays where it is (Ctrl+Shift+G)" data-testid="ungroup">
            <Ungroup size={13} />
            <span>Ungroup</span>
          </button>
        )}
      </div>
    </div>
  );
}

/** A placed form of several pieces (2D or 3D), which Split takes apart. */
function formForSplit(item: SceneItem): boolean {
  const f = item.formId ? useLibrary.getState().snapshots.find((x) => x.id === item.formId) : undefined;
  return !!f && formPieceCount(f) > 1;
}

function FormPicker({ onClose }: { onClose: () => void }) {
  const drag = useDragOffset();
  useLibrary((s) => s.snapshots);
  const mine = fileSnapshots().reverse();
  const recent = recentSnapshots();
  const into = useScenes((s) => {
    const sc = s.scenes.find((x) => x.id === s.activeId);
    const pick = sc?.items.find((x) => x.id === s.selected);
    return pick?.kind === 'group' ? pick.name || 'Group' : null;
  });
  // Tick several, then Add (session 50, Guy); a double-click adds that one straight away.
  const [ticked, setTicked] = useState<string[]>([]);
  const all = [...mine, ...recent];
  const addAll = async (forms: Snapshot[]) => {
    if (!forms.length) return;
    onClose();
    for (const f of forms) await scenes.addForm(f);
    useApp.getState().showToast(
      forms.length === 1
        ? `Added “${forms[0].name}”${into ? ` to ${into}` : ''}. Its material can be changed here without changing the form.`
        : `Added ${forms.length} forms${into ? ` to ${into}` : ''}. Their materials can be changed here without changing the forms.`,
    );
  };
  const toggle = (id: string) => setTicked((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));
  const browse = async () => {
    const got = await importFormFiles();
    if (!got.length) return;
    for (const f of got) await scenes.addForm(f);
    useApp.getState().showToast(got.length === 1 ? `Brought in “${got[0].name}” and added it${into ? ` to ${into}` : ''}.` : `Brought in ${got.length} forms and added them${into ? ` to ${into}` : ''}.`);
    onClose();
  };
  const card = (f: Snapshot, fromFile: boolean) => (
    <li
      key={f.id}
      className={`snap pickable${ticked.includes(f.id) ? ' on' : ''}`}
      onClick={() => toggle(f.id)}
      onDoubleClick={() => void addAll([f])}
      title="Click to tick (several at once), double-click to add just this one"
      data-testid="add-form-card"
    >
      <span className={`pick-tick${ticked.includes(f.id) ? ' on' : ''}`} aria-hidden="true">
        {ticked.includes(f.id) && <Check size={12} strokeWidth={3} />}
      </span>
      <FormScreen snap={f} fromFile={fromFile} onDelete={() => {}} hideActions />
    </li>
  );
  return (
    <div className="dialog-backdrop dim ov-ask" onPointerDown={onClose}>
      <div className="dialog form-picker" style={drag.style} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()} data-testid="form-picker">
        <h3 {...drag.handle}>Add a form{into ? ` to ${into}` : ''}</h3>
        <p className="muted small">Forms from Recent or from your computer join this file.</p>
        <div className="form-picker-list">
          {mine.length > 0 && (
            <>
              <label className="sub-label">This file</label>
              <ul className="snap-list">{mine.map((f) => card(f, true))}</ul>
            </>
          )}
          {recent.length > 0 && (
            <>
              <label className="sub-label">Recent</label>
              <ul className="snap-list">{recent.map((f) => card(f, false))}</ul>
            </>
          )}
          {!mine.length && !recent.length && <p className="muted small">No forms yet. In Inflate, press Save form.</p>}
        </div>
        <div className="dialog-actions">
          <button type="button" className="btn ghost browse" onClick={() => void browse()} title="Open .simform files (or the forms in a .simscene) from this computer" data-testid="form-browse">
            <FolderOpen size={14} /> Browse this computer…
          </button>
          <button type="button" className="btn ghost" onClick={onClose} autoFocus>
            Cancel
          </button>
          <button
            type="button"
            className="btn primary"
            disabled={!ticked.length}
            onClick={() => void addAll(ticked.map((id) => all.find((f) => f.id === id)).filter((f): f is Snapshot => !!f))}
            data-testid="form-picker-add"
          >
            {ticked.length > 1 ? `Add ${ticked.length} to the scene` : 'Add to the scene'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function DeleteSceneDialog({ scene, onClose }: { scene: SimScene; onClose: () => void }) {
  return (
    <div className="dialog-backdrop dim ov-ask" onPointerDown={onClose} onClick={(e) => e.stopPropagation()}>
      <div className="dialog ask" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()} data-testid="delete-scene-dialog">
        <h3>Delete this scene from the file?</h3>
        <p className="muted small">“{scene.name}” is removed from this file. Its forms stay. Save the file to make it permanent.</p>
        <div className="dialog-actions">
          <button type="button" className="btn ghost" onClick={onClose} autoFocus>
            Cancel
          </button>
          <button
            type="button"
            className="btn danger"
            onClick={() => {
              scenes.remove(scene.id);
              onClose();
            }}
          >
            Delete scene
          </button>
        </div>
      </div>
    </div>
  );
}

/** Bring CAD models into the open scene (KeyShot's Import): each is read,
 *  kept in the project and placed on the floor beside what's there. */
async function addModels() {
  const picked = await pickFiles(`${MODEL_ACCEPT},.mtl,.step,.stp,.iges,.igs,.skp,.3dm,${PICTURE_ACCEPT}`);
  const st = useApp.getState();
  // An OBJ's colours live in a .mtl beside it; a browser picker can't read the
  // folder, so the .mtl is picked with it (session 47: the vine came in grey).
  const mtls = new Map(picked.filter((f) => /\.mtl$/i.test(f.name)).map((f) => [f.name.toLowerCase(), f]));
  // Pictures (textures) a DAE or OBJ points to, picked with it (s64).
  const pictures = new Map(picked.filter((f) => PICTURE_RE.test(f.name)).map((f) => [pictureName(f.name), f as Blob]));
  const files = picked.filter((f) => !/\.mtl$/i.test(f.name) && !PICTURE_RE.test(f.name));
  if (!files.length && mtls.size) st.showToast('Pick the .obj together with its .mtl.');
  for (const f of files) {
    const why = cantRead(f.name);
    if (why) {
      st.showToast(why);
      continue;
    }
    st.showToast(`Reading ${f.name}…`);
    try {
      let mtl: string | undefined;
      let noMtl = '';
      if (/\.obj$/i.test(f.name)) {
        const lib = /^mtllib\s+(.+?)\s*$/m.exec(await f.text())?.[1];
        const want = (lib ?? f.name.replace(/\.obj$/i, '.mtl')).split(/[\/]/).pop()!.toLowerCase();
        const mf = mtls.get(want) ?? (mtls.size === 1 && files.length === 1 ? [...mtls.values()][0] : undefined);
        if (mf) mtl = await mf.text();
        else if (lib) noMtl = ` Its colours are in ${lib}: add the model again and pick that file with it.`;
      }
      const fmt = formatOf(f.name);
      const refs = fmt === 'dae' || fmt === 'obj' ? pictureRefs(fmt, fmt === 'dae' ? await f.text() : '', mtl) : [];
      const mine = new Map(refs.flatMap((r) => (pictures.has(r) ? [[r, pictures.get(r)!] as const] : [])));
      const m = await models.add(f.name, f, { ...(mtl ? { mtl } : {}), ...(mine.size ? { pictures: mine } : {}) });
      scenes.addModel(m.id);
      const missing = refs.filter((r) => !mine.has(r));
      if (missing.length) {
        // A SketchUp DAE keeps its pictures in a folder beside it: pick that folder.
        st.showToast(
          `Added “${m.name}”. ${missing.length} of its picture${missing.length > 1 ? 's' : ''} (textures) ${missing.length > 1 ? 'are' : 'is'} in another file: shown in plain colour until added.`,
          { label: 'Pick the pictures folder', run: () => void findPictures(m.id, m.name, missing) },
          20000,
        );
        continue;
      }
      const big = Math.max(...m.size);
      st.showToast(`Added “${m.name}”: ${m.size.join(' × ')} mm, read as ${m.units}${m.triangles > 1_500_000 ? `. ${Math.round(m.triangles / 1e6)} M triangles: it may be slow` : ''}. Wrong size? Change “Read as” below.${big > 50000 ? ' (It is over 50 m.)' : ''}${noMtl}`);
    } catch (e) {
      st.showToast(String((e as Error)?.message ?? e));
    }
  }
}

const PICTURE_ACCEPT = '.jpg,.jpeg,.png,.bmp,.gif,.webp';
const PICTURE_RE = /\.(jpe?g|png|bmp|gif|webp)$/i;

/** A model's missing pictures, from a folder picked (and the folders in it). */
async function findPictures(id: string, name: string, missing: string[]) {
  const st = useApp.getState();
  const all = await pickFolder();
  if (!all.length) return;
  const want = new Set(missing);
  const found = new Map(all.filter((f) => want.has(pictureName(f.name))).map((f) => [pictureName(f.name), f as Blob]));
  if (!found.size) {
    st.showToast(`None of “${name}”'s pictures are in that folder (looking for ${missing.slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''}).`);
    return;
  }
  st.showToast(`Reading “${name}” with its pictures…`);
  await models.addPictures(id, found);
  const left = missing.length - found.size;
  st.showToast(`“${name}”: ${found.size} picture${found.size > 1 ? 's' : ''} added${left ? `, ${left} still missing` : ''}. Kept in the project.`);
}

/** A picked model: where it came from, how it was read (units, up), its own materials. */
function ModelFacts({ model, item }: { model: SimModel; item: SceneItem }) {
  const UNITS: { value: ModelUnits; label: string }[] = [
    { value: 'mm', label: 'mm' },
    { value: 'cm', label: 'cm' },
    { value: 'm', label: 'm' },
    { value: 'in', label: 'in' },
  ];
  return (
    <div className="model-facts" data-testid="model-facts">
      <span className="muted small">
        {model.file} · {model.size.join(' × ')} mm · {model.triangles.toLocaleString()} triangles{model.cameFrom ? ` · from ${model.cameFrom}` : ''}
      </span>
      <div className="model-read">
        <span>Read as</span>
        <Segmented small value={model.units} options={UNITS} onChange={(v) => void models.reread(model.id, { units: v })} />
        <Segmented
          small
          value={model.up}
          options={[
            { value: 'z', label: 'Z up', title: 'Most CAD (STL, 3MF, SolidWorks, Rhino)' },
            { value: 'y', label: 'Y up', title: 'glTF, OBJ, FBX, Blender exports' },
          ]}
          onChange={(v) => void models.reread(model.id, { up: v })}
        />
      </div>
      {item.finish && (
        <button className="snap-btn" onClick={() => scenes.updatePart(item.id, { finish: undefined })} title="Back to the materials the file came with">
          <RotateCcw size={12} /> Own materials
        </button>
      )}
    </div>
  );
}

/** Studio lists (Guy, session 40): the Studio tab never scrolls. Both lists
 *  scroll inside and have a grip to size them; the one sized last keeps its
 *  height and the other gives way (down to one row). Cameras (`fill`) start by
 *  taking the room that's left; environments start at two rows. */
const PRIO_KEY = 'simflate.studioList.prio';
function SizedList({ id, picked, fill, rows = 2, children }: { id: string; picked: string; fill?: boolean; rows?: number; children: ReactNode }) {
  const key = `simflate.studioList.${id}`;
  const box = useRef<HTMLDivElement>(null);
  const [h, setH] = useState<number>(() => {
    try {
      return Number(localStorage.getItem(key)) || 0;
    } catch {
      return 0;
    }
  });
  const rowH = () => (box.current?.querySelector('.tree-row') as HTMLElement | null)?.offsetHeight || 25;
  const [def, setDef] = useState(rows * 25);
  useLayoutEffect(() => {
    setDef(rows * rowH());
    // Which list gives way: the one not sized last (cameras give way by default).
    const tab = box.current?.closest('.studio-both') as HTMLElement | null;
    if (tab && !tab.dataset.prio) {
      try {
        tab.dataset.prio = localStorage.getItem(PRIO_KEY) || 'none';
      } catch {
        tab.dataset.prio = 'none';
      }
    }
  }, []);
  // A height saved before (or a smaller window) never squashes the other list below its one row.
  useLayoutEffect(() => {
    const fit = () => {
      const el = box.current;
      const tab = el?.closest('.studio-both') as HTMLElement | null;
      if (!el || !tab || !h) return;
      const other = tab.querySelector(`.studio-scroll:not([data-list='${id}'])`) as HTMLElement | null;
      if (!other) return;
      const otherRow = (other.querySelector('.tree-row') as HTMLElement | null)?.offsetHeight || 25;
      const short = otherRow - other.clientHeight + Math.max(0, tab.scrollHeight - tab.clientHeight);
      if (short > 1) {
        const next = Math.max(rowH(), h - short);
        if (next !== h) {
          setH(next);
          save(next);
        }
      }
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  });
  // The picked row stays in sight, within the box (scrollIntoView would move the tab too).
  useLayoutEffect(() => {
    const el = box.current;
    const row = el?.querySelector('.studio-row.on') as HTMLElement | null;
    if (!el || !row) return;
    if (row.offsetTop < el.scrollTop) el.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > el.scrollTop + el.clientHeight) el.scrollTop = row.offsetTop + row.offsetHeight - el.clientHeight;
  }, [picked, def, h]);
  function save(v: number | null) {
    try {
      if (v === null) localStorage.removeItem(key);
      else localStorage.setItem(key, String(v));
    } catch {
      /* kept for this session only */
    }
  }
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = box.current;
    const tab = el?.closest('.studio-both, .studio-one') as HTMLElement | null;
    if (!el || !tab) return;
    // This list now keeps its size; the other gives way.
    tab.dataset.prio = id;
    try {
      localStorage.setItem(PRIO_KEY, id);
    } catch {
      /* fine */
    }
    const y0 = e.clientY;
    const h0 = el.clientHeight;
    const r = rowH();
    let last = h0;
    // The other list gives way down to one row and no further (it never folds into what's below it).
    const other = tab.querySelector(`.studio-scroll:not([data-list='${id}'])`) as HTMLElement | null;
    const otherRow = (other?.querySelector('.tree-row') as HTMLElement | null)?.offsetHeight || r;
    // On its own in a tab (Camera, Environment): as far as the tab has room (the check below stops it).
    const most = tab.classList.contains('studio-one') ? 100000 : h0 + Math.max(0, (other?.clientHeight ?? 0) - otherRow);
    const move = (ev: PointerEvent) => {
      let want = Math.round(Math.min(Math.max(h0 + ev.clientY - y0, r), most));
      el.style.maxHeight = `${want}px`;
      // Never past the point where the tab would scroll (the other list at its one row).
      const over = tab.scrollHeight - tab.clientHeight;
      if (over > 0) want = Math.max(r, want - over);
      el.style.maxHeight = `${want}px`;
      last = want;
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setH(last);
      save(last);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const usual = fill ? undefined : def;
  return (
    <>
      <div className="studio-scroll" data-list={id} ref={box} style={{ maxHeight: h || usual }}>
        {children}
      </div>
      <div
        className="studio-grip"
        onPointerDown={drag}
        onDoubleClick={() => {
          setH(0);
          save(null);
          if (box.current) box.current.style.maxHeight = '';
        }}
        title="Drag to show more or fewer (the other list gives way); double-click for the usual size"
        data-testid={`${id}-grip`}
      />
    </>
  );
}
