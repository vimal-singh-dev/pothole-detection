window.ROADGUARD_SEED = (() => {
  const DISTRICTS = [
    { id: "D1", name: "Northgate District", short: "Northgate", corridor: "NH-48 Arterial", pci: 74, budgetAlloc: 145000, budgetSpent: 108400, slaAvgHrs: 3.9, mapPolygon: "30,30 335,30 310,195 30,210", labelPos: { x: 165, y: 110 } },
    { id: "D2", name: "Central Core", short: "Central", corridor: "Civic Center Loop", pci: 68, budgetAlloc: 185000, budgetSpent: 149200, slaAvgHrs: 3.4, mapPolygon: "335,30 665,30 650,215 310,195", labelPos: { x: 490, y: 115 } },
    { id: "D3", name: "Eastside Industrial", short: "Eastside", corridor: "Harbor Freight Blvd", pci: 61, budgetAlloc: 165000, budgetSpent: 141800, slaAvgHrs: 5.1, mapPolygon: "665,30 970,30 970,235 650,215", labelPos: { x: 820, y: 120 } },
    { id: "D4", name: "Westlake Corridor", short: "Westlake", corridor: "Westlake Pkwy", pci: 79, budgetAlloc: 120000, budgetSpent: 78500, slaAvgHrs: 4.4, mapPolygon: "30,210 310,195 340,450 30,450", labelPos: { x: 170, y: 340 } },
    { id: "D5", name: "Harbor Freight Zone", short: "Harbor", corridor: "Ring Road Express", pci: 64, budgetAlloc: 175000, budgetSpent: 138900, slaAvgHrs: 4.8, mapPolygon: "310,195 650,215 675,450 340,450", labelPos: { x: 500, y: 340 } },
    { id: "D6", name: "Southview Heights", short: "Southview", corridor: "Metro Spine Ave", pci: 83, budgetAlloc: 110000, budgetSpent: 64200, slaAvgHrs: 3.6, mapPolygon: "650,215 970,235 970,450 675,450", labelPos: { x: 825, y: 345 } }
  ];

  const CORRIDORS = [
    { name: "NH-48 Arterial", path: "M 45 145 Q 250 115 470 155 T 950 120" },
    { name: "Civic Center Loop", path: "M 325 45 L 355 430 M 640 45 L 660 435" },
    { name: "Ring Road Express", path: "M 45 275 Q 340 245 645 280 T 955 265" },
    { name: "Metro Spine Ave", path: "M 180 45 Q 230 245 205 435" },
    { name: "Harbor Freight Blvd", path: "M 660 220 Q 800 265 955 370" }
  ];

  const CREWS = [
    { id: "CREW-A", name: "Crew Alpha", unitCode: "UNIT-01", equipment: "Hot-Mix Paver", district: "Central Core", lead: "R. Deshmukh", status: "On Site", weeklyCompleted: 19, mapX: 465, mapY: 162 },
    { id: "CREW-B", name: "Crew Bravo", unitCode: "UNIT-02", equipment: "Infrared Patcher", district: "Northgate District", lead: "S. Nair", status: "En Route", weeklyCompleted: 16, mapX: 215, mapY: 138 },
    { id: "CREW-C", name: "Crew Charlie", unitCode: "UNIT-03", equipment: "Cold-Mix Unit", district: "Eastside Industrial", lead: "A. Verma", status: "Available", weeklyCompleted: 14, mapX: 790, mapY: 155 },
    { id: "CREW-D", name: "Crew Delta", unitCode: "UNIT-04", equipment: "Milling Rig", district: "Harbor Freight Zone", lead: "M. Kapoor", status: "Available", weeklyCompleted: 12, mapX: 545, mapY: 318 }
  ];

  const DEMOS = [
    {
      id: "demo-1",
      title: "Arterial Lane Crater",
      subtitle: "NH-48 Arterial · Severe Asphalt Cavity",
      imageUrl: "/demo/images/pothole_nh48_01.jpg",
      corridor: "NH-48 Arterial",
      district: "Northgate District",
      lat: 28.4595,
      lon: 77.0266,
      pciScore: 72,
      pavementContext: "Bituminous Asphalt · Dry Daylight · Heavy Freight Lane",
      recommendedRepair: "Full-Depth Infrared Asphalt Patch",
      detections: [
        {
          id: "DET-1", cls: 3, class_code: "D40", label: "Pothole Cavity", severity: "Critical",
          confidence: 65.5, bbox: { x1: 0.6776, y1: 0.759, x2: 0.9897, y2: 0.8911 },
          width_cm: 106.1, depth_cm: 8.5, area_m2: 0.52,
          repair_method: "Full-Depth Infrared Asphalt Patch",
          engineering_notes: "Active structural pavement cavity posing immediate tire/suspension hazard.",
          estimated_cost: 360
        }
      ]
    },
    {
      id: "demo-2",
      title: "Flooded Crosswalk Potholes",
      subtitle: "Civic Center Loop · Moisture-Infiltrated Defects",
      imageUrl: "/demo/images/pothole_city_02.jpg",
      corridor: "Civic Center Loop",
      district: "Central Core",
      lat: 28.5494,
      lon: 77.2001,
      pciScore: 66,
      pavementContext: "Bituminous Asphalt · Surface Moisture / Glare Detected · Urban Crossing",
      recommendedRepair: "Pump-Dry & Hot-Mix Full-Depth Patch",
      detections: [
        {
          id: "DET-1", cls: 3, class_code: "D40", label: "Pothole Cavity", severity: "Critical",
          confidence: 62.7, bbox: { x1: 0.7137, y1: 0.7215, x2: 0.8529, y2: 0.7993 },
          width_cm: 47.3, depth_cm: 7.4, area_m2: 0.14,
          repair_method: "Full-Depth Infrared Asphalt Patch",
          engineering_notes: "Water-filled cavity near pedestrian crossing; evacuate standing moisture before tack coat.",
          estimated_cost: 240
        },
        {
          id: "DET-2", cls: 3, class_code: "D40", label: "Secondary Wheel-Path Cavity", severity: "Moderate",
          confidence: 48.2, bbox: { x1: 0.42, y1: 0.74, x2: 0.56, y2: 0.82 },
          width_cm: 42.0, depth_cm: 5.8, area_m2: 0.16,
          repair_method: "Cold-Mix Rapid Seal + Infrared Bond",
          engineering_notes: "Adjacent raveling depression accelerating edge spalling.",
          estimated_cost: 160
        }
      ]
    },
    {
      id: "demo-3",
      title: "Storm Drain Edge Collapse",
      subtitle: "Harbor Freight Blvd · Fatigue & Shoulder Shear",
      imageUrl: "/demo/images/alligator_crack_01.jpg",
      corridor: "Harbor Freight Blvd",
      district: "Eastside Industrial",
      lat: 19.0760,
      lon: 72.8777,
      pciScore: 58,
      pavementContext: "Heavy Industrial Asphalt · Sub-Grade Fatigue · Drainage Margin",
      recommendedRepair: "Localized Milling & 50mm Hot-Mix Overlay",
      detections: [
        {
          id: "DET-1", cls: 2, class_code: "D20", label: "Alligator Fatigue Cracking", severity: "Moderate",
          confidence: 84.8, bbox: { x1: 0.005, y1: 0.6924, x2: 0.8551, y2: 0.9796 },
          width_cm: 220.0, depth_cm: 7.9, area_m2: 3.07,
          repair_method: "Localized Milling & 50mm Hot-Mix Overlay",
          engineering_notes: "Interconnected fatigue mesh along storm curb indicating sub-base saturation.",
          estimated_cost: 950
        }
      ]
    },
    {
      id: "demo-4",
      title: "Post-Repair QA Verification",
      subtitle: "Metro Spine Ave · Cleared Compaction Surface",
      imageUrl: "/demo/images/repaired_qa_01.jpg",
      corridor: "Metro Spine Ave",
      district: "Southview Heights",
      lat: 28.6139,
      lon: 77.2090,
      pciScore: 94,
      pavementContext: "Dense-Graded Asphalt · Dry Daylight · Post-Repair QA Verified",
      recommendedRepair: "No Structural Repair Required — QA Cleared",
      detections: []
    }
  ];

  const EXTRA_MEDIA = {
    videos: [
      { id: "vid-1", title: "Highway Dashcam Patrol (NH-48)", url: "/demo/videos/highway_pothole_patrol.webm", corridor: "NH-48 Arterial", district: "Northgate District", lat: 28.4744, lon: 77.0689, duration: "0:10" },
      { id: "vid-2", title: "Urban Arterial Scan (Central)", url: "/demo/videos/urban_arterial_scan.webm", corridor: "Civic Center Loop", district: "Central Core", lat: 12.9756, lon: 77.6066, duration: "0:10" }
    ]
  };

  const now = Date.now();
  const hrsAgo = (h) => new Date(now - h * 3600 * 1000).toISOString();

  const WORK_ORDERS = [
    {
      id: "WO-2401",
      corridor: "NH-48 Arterial",
      district: "Northgate District",
      lat: 28.4595,
      lon: 77.0266,
      mapX: 205,
      mapY: 132,
      damageType: "D40 · Pothole Cavity",
      severity: "Critical",
      status: "Dispatched",
      widthCm: 106,
      depthCm: 9.2,
      areaM2: 0.62,
      confidence: 89.4,
      estimatedCost: 580,
      slaHoursRemaining: 3.5,
      assignedCrew: "Crew Bravo",
      repairMethod: "Full-Depth Infrared Asphalt Patch",
      imageUrl: "/demo/images/pothole_nh48_01.jpg",
      notes: "High-speed freight lane cavity near exit ramp; traffic cones requested.",
      createdAt: hrsAgo(5),
      updatedAt: hrsAgo(1),
      audit: [
        { ts: hrsAgo(5), text: "Detected via Dashcam Fleet Unit #14 and filed automatically." },
        { ts: hrsAgo(3), text: "Verified by Engineering Desk (PCI impact -18)." },
        { ts: hrsAgo(1), text: "Dispatched Crew Bravo (Infrared Patcher)." }
      ]
    },
    {
      id: "WO-2402",
      corridor: "Civic Center Loop",
      district: "Central Core",
      lat: 28.5494,
      lon: 77.2001,
      mapX: 472,
      mapY: 158,
      damageType: "D40 · Flooded Crater",
      severity: "Critical",
      status: "In Progress",
      widthCm: 84,
      depthCm: 8.6,
      areaM2: 0.48,
      confidence: 86.1,
      estimatedCost: 490,
      slaHoursRemaining: 2.0,
      assignedCrew: "Crew Alpha",
      repairMethod: "Pump-Dry & Hot-Mix Full-Depth Patch",
      imageUrl: "/demo/images/pothole_city_02.jpg",
      notes: "Standing water pumped; hot-mix compaction underway.",
      createdAt: hrsAgo(8),
      updatedAt: hrsAgo(0.5),
      audit: [
        { ts: hrsAgo(8), text: "Reported by citizen commuter & LiDAR patrol." },
        { ts: hrsAgo(6), text: "Verified & elevated to Critical SLA (24h)." },
        { ts: hrsAgo(2), text: "Crew Alpha arrived on site and began dewatering." }
      ]
    },
    {
      id: "WO-2403",
      corridor: "Harbor Freight Blvd",
      district: "Eastside Industrial",
      lat: 19.0760,
      lon: 72.8777,
      mapX: 795,
      mapY: 268,
      damageType: "D20 · Edge Collapse",
      severity: "Critical",
      status: "Reported",
      widthCm: 195,
      depthCm: 7.9,
      areaM2: 2.85,
      confidence: 84.8,
      estimatedCost: 1120,
      slaHoursRemaining: 11.0,
      assignedCrew: "Unassigned",
      repairMethod: "Localized Milling & 50mm Hot-Mix Overlay",
      imageUrl: "/demo/images/alligator_crack_01.jpg",
      notes: "Storm drain apron fatigue cracking under container trucks.",
      createdAt: hrsAgo(2.5),
      updatedAt: hrsAgo(2.5),
      audit: [
        { ts: hrsAgo(2.5), text: "Ingested from LiDAR Patrol #07 (Eastside Corridor)." }
      ]
    },
    {
      id: "WO-2404",
      corridor: "Ring Road Express",
      district: "Harbor Freight Zone",
      lat: 18.5204,
      lon: 73.8567,
      mapX: 525,
      mapY: 282,
      damageType: "D20 · Fatigue Mesh",
      severity: "Moderate",
      status: "Verified",
      widthCm: 142,
      depthCm: 5.1,
      areaM2: 1.65,
      confidence: 80.3,
      estimatedCost: 680,
      slaHoursRemaining: 28.0,
      assignedCrew: "Unassigned",
      repairMethod: "50mm Asphalt Milling & Tack Seal",
      imageUrl: "/demo/images/alligator_crack_02.jpg",
      notes: "Scheduled for milling rig rotation once Harbor staging clears.",
      createdAt: hrsAgo(14),
      updatedAt: hrsAgo(9),
      audit: [
        { ts: hrsAgo(14), text: "Detected via Municipal Bus Dashcam #22." },
        { ts: hrsAgo(9), text: "Verified by District Inspector." }
      ]
    },
    {
      id: "WO-2405",
      corridor: "Westlake Pkwy",
      district: "Westlake Corridor",
      lat: 26.9124,
      lon: 75.7873,
      mapX: 162,
      mapY: 315,
      damageType: "D00 · Longitudinal Crack",
      severity: "Minor",
      status: "Verified",
      widthCm: 64,
      depthCm: 2.8,
      areaM2: 0.34,
      confidence: 73.5,
      estimatedCost: 210,
      slaHoursRemaining: 52.0,
      assignedCrew: "Unassigned",
      repairMethod: "Hot-Pour Rubberized Crack Sealing",
      imageUrl: "/demo/images/longitudinal_crack_01.jpg",
      notes: "Preventive sealing prior to monsoon onset.",
      createdAt: hrsAgo(22),
      updatedAt: hrsAgo(16),
      audit: [
        { ts: hrsAgo(22), text: "Logged by Westlake road inspection van." },
        { ts: hrsAgo(16), text: "Verified for preventive crack-seal batch." }
      ]
    },
    {
      id: "WO-2406",
      corridor: "Metro Spine Ave",
      district: "Southview Heights",
      lat: 28.6139,
      lon: 77.2090,
      mapX: 830,
      mapY: 365,
      damageType: "D40 · Pothole Cavity",
      severity: "Repaired",
      status: "Repaired",
      widthCm: 72,
      depthCm: 6.4,
      areaM2: 0.41,
      confidence: 91.2,
      estimatedCost: 340,
      slaHoursRemaining: 0,
      assignedCrew: "Crew Delta",
      repairMethod: "Full-Depth Infrared Asphalt Patch",
      imageUrl: "/demo/images/repaired_qa_01.jpg",
      notes: "Compaction density verified at 96.4%; QA photo cleared.",
      createdAt: hrsAgo(46),
      updatedAt: hrsAgo(12),
      audit: [
        { ts: hrsAgo(46), text: "Reported by Metro Spine Patrol." },
        { ts: hrsAgo(30), text: "Dispatched Crew Delta." },
        { ts: hrsAgo(12), text: "Marked Repaired & QA Verified (PCI 94)." }
      ]
    },
    {
      id: "WO-2407",
      corridor: "NH-48 Arterial",
      district: "Northgate District",
      lat: 28.4712,
      lon: 77.0411,
      mapX: 280,
      mapY: 118,
      damageType: "D00 · Lane Fracture",
      severity: "Minor",
      status: "Repaired",
      widthCm: 58,
      depthCm: 2.3,
      areaM2: 0.29,
      confidence: 70.1,
      estimatedCost: 190,
      slaHoursRemaining: 0,
      assignedCrew: "Crew Bravo",
      repairMethod: "Hot-Pour Rubberized Crack Sealing",
      imageUrl: "/demo/images/longitudinal_crack_02.jpg",
      notes: "Completed during overnight maintenance window.",
      createdAt: hrsAgo(58),
      updatedAt: hrsAgo(20),
      audit: [
        { ts: hrsAgo(58), text: "Detected via Fleet Patrol." },
        { ts: hrsAgo(20), text: "Marked Repaired by Crew Bravo." }
      ]
    },
    {
      id: "WO-2408",
      corridor: "Ring Road Express",
      district: "Central Core",
      lat: 28.5620,
      lon: 77.2140,
      mapX: 570,
      mapY: 245,
      damageType: "D40 · Junction Pothole",
      severity: "Moderate",
      status: "Reported",
      widthCm: 62,
      depthCm: 5.5,
      areaM2: 0.31,
      confidence: 62.1,
      estimatedCost: 310,
      slaHoursRemaining: 19.5,
      assignedCrew: "Unassigned",
      repairMethod: "Cold-Mix Rapid Patch",
      imageUrl: "/demo/images/pothole_junction_03.jpg",
      notes: "Bus bay deceleration zone depression.",
      createdAt: hrsAgo(4),
      updatedAt: hrsAgo(4),
      audit: [
        { ts: hrsAgo(4), text: "Submitted via Mobile Dashcam Node #09." }
      ]
    }
  ];

  const ALERTS = [
    {
      id: "ALT-901",
      workOrderId: "WO-2403",
      source: "LiDAR Patrol #07",
      corridor: "Harbor Freight Blvd",
      district: "Eastside Industrial",
      severity: "Critical",
      message: "Drainage shoulder fatigue collapse (2.85 m²) detected along container lane.",
      acknowledged: false,
      createdAt: hrsAgo(2.4)
    },
    {
      id: "ALT-902",
      workOrderId: "WO-2401",
      source: "Fleet Dashcam #14",
      corridor: "NH-48 Arterial",
      district: "Northgate District",
      severity: "Critical",
      message: "9.2 cm deep cavity impacting outer express lane — SLA 3.5 hrs remaining.",
      acknowledged: false,
      createdAt: hrsAgo(1.2)
    },
    {
      id: "ALT-903",
      workOrderId: "WO-2408",
      source: "Citizen Mobile AI",
      corridor: "Ring Road Express",
      district: "Central Core",
      severity: "Moderate",
      message: "Bus bay deceleration pothole confirmed by 2 commuter passes.",
      acknowledged: false,
      createdAt: hrsAgo(0.8)
    },
    {
      id: "ALT-904",
      workOrderId: "WO-2402",
      source: "Accelerometer + Vision",
      corridor: "Civic Center Loop",
      district: "Central Core",
      severity: "Critical",
      message: "Water-filled crater trigger verified; Crew Alpha actively dewatering.",
      acknowledged: true,
      createdAt: hrsAgo(4.1)
    }
  ];

  const THROUGHPUT_6M = [
    { month: "Jul", detected: 142, repaired: 128 },
    { month: "Aug", detected: 168, repaired: 149 },
    { month: "Sep", detected: 194, repaired: 171 },
    { month: "Oct", detected: 176, repaired: 169 },
    { month: "Nov", detected: 158, repaired: 152 },
    { month: "Dec", detected: 134, repaired: 121 }
  ];

  const SAMPLE_CSV = [
    "corridor,district,damage_type,severity,width_cm,depth_cm,area_m2,estimated_cost,lat,lon,notes",
    "NH-48 Arterial,Northgate District,D40 · Pothole Cavity,Critical,95,8.4,0.48,460,28.4612,77.0315,Fast lane edge break",
    "Harbor Freight Blvd,Eastside Industrial,D20 · Alligator Fatigue,Moderate,150,4.9,1.80,740,19.0785,72.8810,Truck turning apron",
    "Metro Spine Ave,Southview Heights,D00 · Longitudinal Crack,Minor,70,2.5,0.32,190,28.6160,77.2110,Preventive crack seal"
  ].join("\n");

  return {
    DISTRICTS,
    CORRIDORS,
    CREWS,
    DEMOS,
    EXTRA_MEDIA,
    WORK_ORDERS,
    ALERTS,
    THROUGHPUT_6M,
    SAMPLE_CSV
  };
})();
