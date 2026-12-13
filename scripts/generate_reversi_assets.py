"""
Blender 5.x 用 リバーシ 3Dアセット生成スクリプト
生成物:
  - assets/models/reversi_board.glb (8x8リバーシ盤: 木製フレーム + グリーンフェルト盤面 + グリッド溝 + 星点)
  - assets/models/reversi_disc.glb  (両面リバーシ駒: 上面=黒 / 下面=白 + 側面リブ加工)
"""

import os
import math
import bpy
import bmesh
from mathutils import Vector

# 出力先ディレクトリ設定
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_DIR = os.path.dirname(SCRIPT_DIR)
MODELS_DIR = os.path.join(PROJECT_DIR, "assets", "models")
os.makedirs(MODELS_DIR, exist_ok=True)


def clear_scene():
    """シーン内の全オブジェクト・メッシュ・マテリアルを初期化"""
    bpy.ops.wm.read_factory_settings(use_empty=True)


def get_principled_bsdf(mat):
    """ロケールに依存せず Principled BSDF ノードを取得"""
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    for node in nodes:
        if node.type == "BSDF_PRINCIPLED":
            return node
    bsdf = nodes.new(type="ShaderNodeBsdfPrincipled")
    output = next((n for n in nodes if n.type == "OUTPUT_MATERIAL"), None)
    if output is None:
        output = nodes.new(type="ShaderNodeOutputMaterial")
    mat.node_tree.links.new(bsdf.outputs["BSDF"], output.inputs["Surface"])
    return bsdf


def set_input_safe(node, name, value):
    """Blenderバージョン差異を吸収してソケット値を設定"""
    if name in node.inputs:
        node.inputs[name].default_value = value


def make_material(name, base_color, roughness=0.4, metallic=0.0, coat_weight=0.0, coat_roughness=0.1):
    """PBRマテリアルを作成"""
    mat = bpy.data.materials.new(name=name)
    bsdf = get_principled_bsdf(mat)
    set_input_safe(bsdf, "Base Color", base_color)
    set_input_safe(bsdf, "Roughness", roughness)
    set_input_safe(bsdf, "Metallic", metallic)
    set_input_safe(bsdf, "Coat Weight", coat_weight)
    set_input_safe(bsdf, "Coat Roughness", coat_roughness)
    return mat


def add_beveled_box(name, size_x, size_y, size_z, location, bevel_width=0.03, bevel_segments=3, mat=None):
    """面取りされた直方体メッシュを生成"""
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)

    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=(size_x, size_y, size_z), verts=bm.verts)
    if bevel_width > 0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel_width,
            segments=bevel_segments,
            profile=0.5,
            affect="EDGES",
            clamp_overlap=True,
        )
    bm.to_mesh(mesh)
    bm.free()

    obj.location = location
    if mat:
        obj.data.materials.append(mat)
    # スムーズシェード
    for poly in obj.data.polygons:
        poly.use_smooth = True
    return obj


def build_board_glb():
    """
    8x8 リバーシ盤モデルを構築して GLB にエクスポート
    座標系（Blender Z-up -> glTF Y-up 自動変換）:
      - 1マス = 1.0 x 1.0 ユニット
      - 盤面全体 = 8.0 x 8.0 (X: -4.0〜+4.0, Y: -4.0〜+4.0)
      - プレイ面の上面 = Z = 0.0 (glTF変換後は Y = 0.0)
    """
    clear_scene()

    # マテリアル定義
    mat_wood_outer = make_material(
        "BoardWoodFrame",
        base_color=(0.075, 0.042, 0.025, 1.0),  # 深いウォルナット材
        roughness=0.34,
        metallic=0.04,
        coat_weight=0.35,
        coat_roughness=0.18,
    )
    mat_wood_trim = make_material(
        "BoardGoldTrim",
        base_color=(0.55, 0.42, 0.18, 1.0),  # 控えめな真鍮アクセント
        roughness=0.28,
        metallic=0.75,
    )
    mat_felt_main = make_material(
        "BoardFeltGreen",
        base_color=(0.018, 0.215, 0.125, 1.0),  # 高級感のある深いオセログリーン
        roughness=0.72,
        metallic=0.0,
    )
    mat_felt_alt = make_material(
        "BoardFeltGreenAlt",
        base_color=(0.014, 0.185, 0.105, 1.0),  # 微妙なチェッカー陰影
        roughness=0.75,
        metallic=0.0,
    )
    mat_grid_line = make_material(
        "BoardGridLine",
        base_color=(0.004, 0.045, 0.028, 1.0),  # 深いグリッド溝
        roughness=0.85,
        metallic=0.0,
    )
    mat_star = make_material(
        "BoardStarDot",
        base_color=(0.008, 0.055, 0.035, 1.0),
        roughness=0.5,
        metallic=0.1,
    )

    # 1) 土台（外枠ベース）
    # 幅 9.0 x 9.0、厚み 0.56、上面が Z = -0.02 になるよう配置
    add_beveled_box(
        "BoardBase",
        size_x=9.05,
        size_y=9.05,
        size_z=0.56,
        location=(0.0, 0.0, -0.30),
        bevel_width=0.09,
        bevel_segments=4,
        mat=mat_wood_outer,
    )

    # 2) 外周の盛り上がった木製リム（4辺）
    rim_thickness = 0.46
    rim_height = 0.22
    rim_z = 0.04  # プレイ面(Z=0)より少し高い縁
    outer_span = 9.0
    offset = 4.0 + rim_thickness * 0.5 + 0.04

    # 上下リム
    add_beveled_box("RimNorth", outer_span, rim_thickness, rim_height, (0.0, offset, rim_z), 0.045, 3, mat_wood_outer)
    add_beveled_box("RimSouth", outer_span, rim_thickness, rim_height, (0.0, -offset, rim_z), 0.045, 3, mat_wood_outer)
    # 左右リム
    add_beveled_box("RimEast", rim_thickness, 8.12, rim_height, (offset, 0.0, rim_z), 0.045, 3, mat_wood_outer)
    add_beveled_box("RimWest", rim_thickness, 8.12, rim_height, (-offset, 0.0, rim_z), 0.045, 3, mat_wood_outer)

    # 3) 内側の細い真鍮トリム（プレイ面と木枠の境界）
    trim_w = 0.045
    trim_h = 0.06
    trim_z = 0.005
    trim_off = 4.035
    add_beveled_box("TrimN", 8.12, trim_w, trim_h, (0.0, trim_off, trim_z), 0.008, 2, mat_wood_trim)
    add_beveled_box("TrimS", 8.12, trim_w, trim_h, (0.0, -trim_off, trim_z), 0.008, 2, mat_wood_trim)
    add_beveled_box("TrimE", trim_w, 8.05, trim_h, (trim_off, 0.0, trim_z), 0.008, 2, mat_wood_trim)
    add_beveled_box("TrimW", trim_w, 8.05, trim_h, (-trim_off, 0.0, trim_z), 0.008, 2, mat_wood_trim)

    # 4) プレイ面ベース（暗い溝色）
    add_beveled_box(
        "PlayfieldBed",
        size_x=8.04,
        size_y=8.04,
        size_z=0.06,
        location=(0.0, 0.0, -0.04),
        bevel_width=0.005,
        bevel_segments=1,
        mat=mat_grid_line,
    )

    # 5) 64マスのフェルトタイル（ごくわずかな隙間＝溝を作り、市松模様の微細な明暗を付与）
    cell_size = 0.962
    cell_height = 0.036
    cell_z = -cell_height * 0.5  # 上面が Z = 0.0
    for row in range(8):
        for col in range(8):
            cx = (col - 3.5) * 1.0
            cy = (3.5 - row) * 1.0
            mat = mat_felt_main if (row + col) % 2 == 0 else mat_felt_alt
            add_beveled_box(
                f"Cell_{row}_{col}",
                size_x=cell_size,
                size_y=cell_size,
                size_z=cell_height,
                location=(cx, cy, cell_z),
                bevel_width=0.012,
                bevel_segments=2,
                mat=mat,
            )

    # 6) 4つの星点（標準リバーシ盤の (2,2), (2,6), (6,2), (6,6) 交点）
    star_coords = [(-2.0, 2.0), (2.0, 2.0), (-2.0, -2.0), (2.0, -2.0)]
    for idx, (sx, sy) in enumerate(star_coords):
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=24,
            radius=0.065,
            depth=0.014,
            location=(sx, sy, 0.002),
        )
        star_obj = bpy.context.active_object
        star_obj.name = f"StarDot_{idx}"
        star_obj.data.materials.append(mat_star)
        for poly in star_obj.data.polygons:
            poly.use_smooth = True

    # 7) GLB エクスポート
    out_path = os.path.join(MODELS_DIR, "reversi_board.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_materials="EXPORT",
        export_normals=True,
    )
    print(f"[OK] Exported board: {out_path}")


def build_disc_glb():
    """
    両面リバーシ駒モデルを構築して GLB にエクスポート
    座標系（Blender Z-up -> glTF Y-up 自動変換）:
      - 半径 0.405 ユニット（1マス=1.0に対して約81%サイズ）
      - 全高 0.16 ユニット（Z: -0.08〜+0.08）
      - 上半分 (Z > 0): 黒（光沢ブラック樹脂）
      - 下半分 (Z < 0): 白（パールホワイト樹脂）
      - 側面中央に細い溝（継ぎ目）と上下の面取りを施したリアルな造形
    """
    clear_scene()

    mat_black = make_material(
        "DiscBlack",
        base_color=(0.018, 0.022, 0.030, 1.0),
        roughness=0.20,
        metallic=0.06,
        coat_weight=0.65,
        coat_roughness=0.08,
    )
    mat_white = make_material(
        "DiscWhite",
        base_color=(0.90, 0.91, 0.93, 1.0),
        roughness=0.22,
        metallic=0.02,
        coat_weight=0.55,
        coat_roughness=0.10,
    )

    def create_half_disc(name, is_top, mat):
        """回転体（プロファイル回転）で滑らかな面取り・中央くぼみ付きの半駒を生成"""
        sign = 1.0 if is_top else -1.0
        # 断面プロファイル (radius, z) - Z=0の継ぎ目から中心上面まで
        profile = [
            (0.392, 0.002 * sign),   # 継ぎ目のわずかな溝
            (0.406, 0.014 * sign),   # 外周下部
            (0.406, 0.056 * sign),   # 外周上部
            (0.392, 0.072 * sign),   # 面取り1
            (0.365, 0.082 * sign),   # 外周リム頂点
            (0.315, 0.082 * sign),   # リム内側
            (0.275, 0.074 * sign),   # わずかな指掛かりのくぼみ
            (0.000, 0.072 * sign),   # 中心
        ]

        mesh = bpy.data.meshes.new(name)
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)

        bm = bmesh.new()
        segments = 48
        rings = []

        for r, z in profile:
            if r == 0.0:
                v_center = bm.verts.new((0.0, 0.0, z))
                rings.append([v_center])
            else:
                ring = []
                for s in range(segments):
                    angle = (2.0 * math.pi * s) / segments
                    x = r * math.cos(angle)
                    y = r * math.sin(angle)
                    ring.append(bm.verts.new((x, y, z)))
                rings.append(ring)

        # 隣接リング間に面を張る
        for i in range(len(rings) - 1):
            r0 = rings[i]
            r1 = rings[i + 1]
            if len(r1) == 1:
                center_v = r1[0]
                for s in range(segments):
                    s_next = (s + 1) % segments
                    verts = (r0[s], r0[s_next], center_v) if is_top else (r0[s_next], r0[s], center_v)
                    bm.faces.new(verts)
            else:
                for s in range(segments):
                    s_next = (s + 1) % segments
                    verts = (
                        (r0[s], r0[s_next], r1[s_next], r1[s])
                        if is_top
                        else (r0[s_next], r0[s], r1[s], r1[s_next])
                    )
                    bm.faces.new(verts)

        # 底面（継ぎ目側）を閉じる
        bottom_ring = rings[0]
        v_mid_center = bm.verts.new((0.0, 0.0, 0.002 * sign))
        for s in range(segments):
            s_next = (s + 1) % segments
            verts = (bottom_ring[s_next], bottom_ring[s], v_mid_center) if is_top else (bottom_ring[s], bottom_ring[s_next], v_mid_center)
            bm.faces.new(verts)

        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(mesh)
        bm.free()

        obj.data.materials.append(mat)
        for poly in obj.data.polygons:
            poly.use_smooth = True
        return obj

    create_half_disc("DiscHalfBlack", True, mat_black)
    create_half_disc("DiscHalfWhite", False, mat_white)

    out_path = os.path.join(MODELS_DIR, "reversi_disc.glb")
    bpy.ops.export_scene.gltf(
        filepath=out_path,
        export_format="GLB",
        export_yup=True,
        export_materials="EXPORT",
        export_normals=True,
    )
    print(f"[OK] Exported disc: {out_path}")


if __name__ == "__main__":
    build_board_glb()
    build_disc_glb()
    print("[DONE] All Blender 3D assets generated successfully.")
